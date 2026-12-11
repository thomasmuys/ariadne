import {
  cleanLabel,
  MAX_EXTENSIONS,
  MAX_PROBLEM_LENGTH,
  parseSavedExtensions,
  type BrowserExtension,
  type BrowserExtensionsState,
  type ExtensionAction,
  type SavedExtension,
  type SavedExtensions,
} from './extensions.ts';
import { AGENT_PROFILE_ID } from './profiles.ts';

/** What loading an extension's folder found in its manifest. */
export interface LoadedExtension {
  id: string;
  name: string;
  version: string;
}

export interface ExtensionServiceOptions<S> {
  /** The extensions file as read; checked here. */
  saved: unknown;
  /** Saves every profile's extensions; may throw (disk full). */
  save(saved: SavedExtensions): void;
  /** Tells every window about a change. */
  broadcast(state: BrowserExtensionsState): void;
  /** A profile's session, opened if needed; throws for an unknown profile. */
  sessionOf(profile: string): S;
  /** Loads the unpacked extension in `folder`; rejects with why it can't. */
  load(session: S, folder: string): Promise<LoadedExtension>;
  /** Stops an extension the session runs. */
  unload(session: S, id: string): void;
  /** Asks the user for an extension's folder; undefined when they cancel. */
  chooseFolder(): Promise<string | undefined>;
}

/** An extension as the service keeps it: what is saved, and how it runs now. */
interface Entry extends SavedExtension {
  /** Its id while it runs in the profile's session. */
  id: string | undefined;
  problem: string | undefined;
}

/** Why a folder could not be loaded, as the user reads it. */
function problemText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return cleanLabel(text).slice(0, MAX_PROBLEM_LENGTH) || 'It did not load.';
}

/**
 * The extensions the user added to each profile, kept in a file, and
 * loaded into a profile's session when it opens. Agents' own profile never
 * gets any. A change is saved before windows hear of it.
 */
export class ExtensionService<S> {
  readonly #options: ExtensionServiceOptions<S>;
  readonly #byProfile = new Map<string, Entry[]>();
  /** Profiles whose session opened, with it: their extensions are loaded. */
  readonly #sessions = new Map<string, S>();
  #version = 0;

  constructor(options: ExtensionServiceOptions<S>) {
    this.#options = options;
    const saved = parseSavedExtensions(options.saved);
    for (const [profile, list] of Object.entries(saved)) {
      this.#byProfile.set(
        profile,
        list.map((saved) => ({ ...saved, id: undefined, problem: undefined })),
      );
    }
  }

  state(): BrowserExtensionsState {
    const byProfile: Record<string, BrowserExtension[]> = {};
    for (const [profile, entries] of this.#byProfile) {
      byProfile[profile] = entries.map(
        ({ folder, name, version, on, problem }) => ({
          folder,
          name,
          version,
          on,
          problem,
        }),
      );
    }
    return { version: this.#version, byProfile };
  }

  /**
   * The session of `profile`, with the extensions turned on there loaded
   * the first time it is asked for. Every tab's session comes from here.
   */
  sessionOf(profile: string): S {
    const known = this.#sessions.get(profile);
    if (known) return known;
    const session = this.#options.sessionOf(profile);
    if (profile === AGENT_PROFILE_ID) return session;
    this.#sessions.set(profile, session);
    const waiting = (this.#byProfile.get(profile) ?? []).filter((e) => e.on);
    void this.#loadAll(profile, session, waiting);
    return session;
  }

  /** The profile was deleted: its extensions stop and are forgotten. */
  forget(profile: string): void {
    const session = this.#sessions.get(profile);
    for (const entry of this.#byProfile.get(profile) ?? []) {
      if (session && entry.id) this.#options.unload(session, entry.id);
    }
    this.#sessions.delete(profile);
    if (!this.#byProfile.delete(profile)) return;
    try {
      this.#save();
    } catch (error) {
      // The profile is gone; its lines in the file are skipped on load.
      console.warn('Could not save the browser extensions', error);
    }
    this.#broadcast();
  }

  async act(action: ExtensionAction): Promise<void> {
    if (action.type === 'add') return this.#add(action.profile);
    const entries = this.#byProfile.get(action.profile) ?? [];
    const entry = entries.find((e) => e.folder === action.folder);
    if (!entry) return;
    if (action.type === 'remove') {
      this.#change(action.profile, () => {
        entries.splice(entries.indexOf(entry), 1);
      });
      this.#stop(action.profile, entry);
    } else if (action.on !== entry.on) {
      this.#change(action.profile, () => {
        entry.on = action.on;
      });
      if (!action.on) this.#stop(action.profile, entry);
      else await this.#start(action.profile, entry);
    }
    this.#broadcast();
  }

  async #add(profile: string): Promise<void> {
    if (profile === AGENT_PROFILE_ID) return;
    const session = this.sessionOf(profile);
    const entries = this.#byProfile.get(profile) ?? [];
    if (entries.length >= MAX_EXTENSIONS) {
      throw new Error(
        `A profile keeps ${MAX_EXTENSIONS} extensions at most. Remove one first.`,
      );
    }
    const folder = await this.#options.chooseFolder();
    if (!folder) return;
    const known = entries.find((e) => e.folder === folder);
    if (known) {
      if (!known.on)
        await this.act({ type: 'turn', profile, folder, on: true });
      return;
    }
    // Only a folder that loads is added: the user sees why another isn't.
    const loaded = await this.#options.load(session, folder);
    const entry: Entry = {
      folder,
      name: cleanLabel(loaded.name),
      version: cleanLabel(loaded.version),
      on: true,
      id: loaded.id,
      problem: undefined,
    };
    try {
      this.#change(profile, () => {
        entries.push(entry);
        this.#byProfile.set(profile, entries);
      });
    } catch (error) {
      this.#options.unload(session, loaded.id);
      throw error;
    }
    this.#broadcast();
  }

  /** Changes a profile's list and saves it, or undoes the change when saving fails. */
  #change(profile: string, change: () => void): void {
    const before = (this.#byProfile.get(profile) ?? []).map((e) => ({ ...e }));
    change();
    try {
      this.#save();
    } catch (error) {
      const entries = this.#byProfile.get(profile);
      if (entries) entries.splice(0, entries.length, ...before);
      throw error;
    }
  }

  async #loadAll(profile: string, session: S, entries: Entry[]) {
    for (const entry of entries) await this.#start(profile, entry, session);
    if (entries.length > 0) this.#broadcast();
  }

  /** Loads an extension turned on, if its profile's session is open. */
  async #start(
    profile: string,
    entry: Entry,
    session = this.#sessions.get(profile),
  ): Promise<void> {
    if (!session) return;
    try {
      const loaded = await this.#options.load(session, entry.folder);
      // Turned off or removed while it loaded: it stops again.
      if (!entry.on || !this.#isListed(profile, entry)) {
        this.#options.unload(session, loaded.id);
        return;
      }
      entry.id = loaded.id;
      entry.problem = undefined;
      entry.name = cleanLabel(loaded.name) || entry.name;
      entry.version = cleanLabel(loaded.version) || entry.version;
    } catch (error) {
      entry.problem = problemText(error);
    }
  }

  #isListed(profile: string, entry: Entry): boolean {
    return this.#byProfile.get(profile)?.includes(entry) ?? false;
  }

  #stop(profile: string, entry: Entry): void {
    const session = this.#sessions.get(profile);
    if (session && entry.id) this.#options.unload(session, entry.id);
    entry.id = undefined;
    entry.problem = undefined;
  }

  #save(): void {
    const profiles: SavedExtensions = {};
    for (const [profile, entries] of this.#byProfile) {
      if (entries.length === 0) continue;
      profiles[profile] = entries.map(({ folder, name, version, on }) => ({
        folder,
        name,
        version,
        on,
      }));
    }
    this.#options.save(profiles);
  }

  #broadcast(): void {
    this.#version++;
    this.#options.broadcast(this.state());
  }
}
