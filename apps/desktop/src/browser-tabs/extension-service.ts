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
  /**
   * Loads an extension: the unpacked one in `folder`, or for one from the
   * Chrome Web Store the newest version its folder holds. Rejects with why it can't.
   */
  load(
    session: S,
    extension: Pick<SavedExtension, 'folder' | 'store'>,
  ): Promise<LoadedExtension>;
  /** Stops an extension the session runs; false when it wasn't running. */
  unload(session: S, id: string): boolean;
  /** Deletes the files of an extension from the Chrome Web Store, once it is removed. */
  discard(folder: string): Promise<void>;
  /** Asks the user for an extension's folder; undefined when they cancel. */
  chooseFolder(): Promise<string | undefined>;
}

/** An extension as the service keeps it: what is saved, and how it runs now. */
interface Entry extends SavedExtension {
  /** Its id while it runs in the profile's session. */
  id: string | undefined;
  problem: string | undefined;
}

/** Names a profile's extension (its folder or id) in the service's own sets. */
const key = (profile: string, name: string) => `${profile}\n${name}`;

/** Why a folder could not be loaded, as the user reads it. */
function problemText(error: unknown): string {
  const text = error instanceof Error ? error.message : String(error);
  return cleanLabel(text).slice(0, MAX_PROBLEM_LENGTH) || 'It did not load.';
}

/**
 * The extensions the user added to each profile, kept in a file, and
 * loaded into a profile's session when it opens. Agents' own profile never
 * gets any. A change is saved before windows hear of it.
 *
 * Extensions from the Chrome Web Store are installed, updated and removed
 * by the store's support, which loads them into the session itself: it
 * reports here what the session loaded (`installed`) and stopped
 * (`unloaded`), and names the stops it makes on the way to a new version
 * beforehand (`expectUnload`).
 */
export class ExtensionService<S> {
  readonly #options: ExtensionServiceOptions<S>;
  readonly #byProfile = new Map<string, Entry[]>();
  /** Profiles whose session opened, with it: their extensions are loaded. */
  readonly #sessions = new Map<string, S>();
  /** Folders the service is loading itself (`key`): a load seen meanwhile is its own. */
  readonly #loading = new Set<string>();
  /** Extensions stopped on purpose (`key` with the id): their stop is no removal. */
  readonly #stopping = new Set<string>();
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
        ({ folder, store, name, version, on, problem }) => ({
          folder,
          store,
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

  /** Whether the extension in `folder` is listed in `profile`. */
  isListed(profile: string, folder: string): boolean {
    return (
      this.#byProfile.get(profile)?.some((e) => e.folder === folder) ?? false
    );
  }

  /** Whether the extension in `folder` is listed in `profile` and turned on. */
  isOn(profile: string, folder: string): boolean {
    return (
      this.#byProfile.get(profile)?.some((e) => e.folder === folder && e.on) ??
      false
    );
  }

  /** Whether `profile` keeps as many extensions as it may. */
  isFull(profile: string): boolean {
    return (this.#byProfile.get(profile)?.length ?? 0) >= MAX_EXTENSIONS;
  }

  /** The profile was deleted: its extensions stop and are forgotten. */
  forget(profile: string): void {
    for (const entry of this.#byProfile.get(profile) ?? []) {
      this.#stop(profile, entry);
      if (entry.store) this.#discard(entry.folder);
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

  async act(
    action: Exclude<ExtensionAction, { type: 'store' }>,
  ): Promise<void> {
    if (action.type === 'add') return this.#add(action.profile);
    const entries = this.#byProfile.get(action.profile) ?? [];
    const entry = entries.find((e) => e.folder === action.folder);
    if (!entry) return;
    if (action.type === 'remove') {
      this.#change(action.profile, () => {
        entries.splice(entries.indexOf(entry), 1);
      });
      this.#stop(action.profile, entry);
      if (entry.store) this.#discard(entry.folder);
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
    const loaded = await this.#loadOwn(profile, session, {
      folder,
      store: false,
    });
    const entry: Entry = {
      folder,
      store: false,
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
      this.#unload(profile, session, loaded.id);
      throw error;
    }
    this.#broadcast();
  }

  /**
   * The Chrome Web Store's support loaded an extension from `folder` (its
   * folder for that extension) into the session of `profile`: one the
   * user just installed, or the new version of one it updated. It is
   * listed and turned on, unless the profile is full.
   */
  installed(profile: string, folder: string, loaded: LoadedExtension): void {
    const session = this.#sessions.get(profile);
    if (!session || this.#loading.has(key(profile, folder))) return;
    const entries = this.#byProfile.get(profile) ?? [];
    const known = entries.find((e) => e.folder === folder);
    if (!known && entries.length >= MAX_EXTENSIONS) {
      this.#unload(profile, session, loaded.id);
      this.#discard(folder);
      return;
    }
    const entry: Entry = known ?? {
      folder,
      store: true,
      name: '',
      version: '',
      on: true,
      id: undefined,
      problem: undefined,
    };
    try {
      this.#change(profile, () => {
        entry.on = true;
        entry.name = cleanLabel(loaded.name) || entry.name;
        entry.version = cleanLabel(loaded.version) || entry.version;
        if (!known) entries.push(entry);
        this.#byProfile.set(profile, entries);
      });
    } catch (error) {
      // Unlisted, it must not run.
      console.warn('Could not save the browser extensions', error);
      this.#unload(profile, session, loaded.id);
      return;
    }
    entry.id = loaded.id;
    entry.problem = undefined;
    this.#broadcast();
  }

  /** The service's caller is about to stop extension `id` in `profile` on purpose, such as to update it. */
  expectUnload(profile: string, id: string): void {
    this.#stopping.add(key(profile, id));
  }

  /** A new version of the extension in `folder` did not load: it stays stopped, saying why. */
  failed(profile: string, folder: string, error: unknown): void {
    const entry = this.#byProfile
      .get(profile)
      ?.find((e) => e.folder === folder);
    if (!entry) return;
    entry.id = undefined;
    entry.problem = problemText(error);
    this.#broadcast();
  }

  /**
   * The session of `profile` stopped extension `id`. A stop the service
   * did not make or expect is a removal from outside (the Chrome Web
   * Store's own Remove button): one from the store goes from the list,
   * whose files the store deletes; a folder the user added is turned off.
   */
  unloaded(profile: string, id: string): void {
    if (this.#stopping.delete(key(profile, id))) return;
    const entries = this.#byProfile.get(profile) ?? [];
    const entry = entries.find((e) => e.id === id);
    if (!entry) return;
    entry.id = undefined;
    try {
      this.#change(profile, () => {
        if (entry.store) entries.splice(entries.indexOf(entry), 1);
        else entry.on = false;
      });
    } catch (error) {
      console.warn('Could not save the browser extensions', error);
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
      const loaded = await this.#loadOwn(profile, session, entry);
      // Turned off or removed while it loaded: it stops again.
      if (!entry.on || !this.#stillListed(profile, entry)) {
        this.#unload(profile, session, loaded.id);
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

  /** Loads an extension, telling `installed` that the load is the service's own. */
  async #loadOwn(
    profile: string,
    session: S,
    extension: Pick<SavedExtension, 'folder' | 'store'>,
  ): Promise<LoadedExtension> {
    const loading = key(profile, extension.folder);
    this.#loading.add(loading);
    try {
      return await this.#options.load(session, extension);
    } finally {
      this.#loading.delete(loading);
    }
  }

  #unload(profile: string, session: S, id: string): void {
    // Only a stop that happens is heard of; a key left waiting would hide a removal.
    const stopping = key(profile, id);
    this.#stopping.add(stopping);
    if (!this.#options.unload(session, id)) this.#stopping.delete(stopping);
  }

  #discard(folder: string): void {
    this.#options.discard(folder).catch((error: unknown) => {
      // Left on disk; installing it again from the store uses it.
      console.warn('Could not delete an extension’s files', error);
    });
  }

  #stillListed(profile: string, entry: Entry): boolean {
    return this.#byProfile.get(profile)?.includes(entry) ?? false;
  }

  #stop(profile: string, entry: Entry): void {
    const session = this.#sessions.get(profile);
    if (session && entry.id) this.#unload(profile, session, entry.id);
    entry.id = undefined;
    entry.problem = undefined;
  }

  #save(): void {
    const profiles: SavedExtensions = {};
    for (const [profile, entries] of this.#byProfile) {
      if (entries.length === 0) continue;
      profiles[profile] = entries.map(
        ({ folder, store, name, version, on }) => ({
          folder,
          store,
          name,
          version,
          on,
        }),
      );
    }
    this.#options.save(profiles);
  }

  #broadcast(): void {
    this.#version++;
    this.#options.broadcast(this.state());
  }
}
