/**
 * Ad and tracker blocking's settings: on or off for every site, and the
 * sites where the user turned it off. Pure apart from the `save` it is
 * given, and imported by the renderer for its types.
 */

/** What every window shows of ad blocking. `version` grows with each change. */
export interface AdBlockState {
  version: number;
  /** Blocking runs in every profile (Settings › Browser). */
  on: boolean;
  /** Sites (host names) where blocking is off, newest first. */
  allowed: string[];
  /** When the filter lists in use were downloaded (ISO), or null before the first. */
  listsUpdatedAt: string | null;
  /** Why the last download of the lists failed, or null. */
  listsError: string | null;
}

/** A window turns blocking on or off everywhere, or for one site. */
export type AdBlockAction =
  | { type: 'set-on'; on: boolean }
  | { type: 'site'; site: string; blocked: boolean };

/** Sites kept with blocking off; the longest unchanged are forgotten first. */
export const MAX_ALLOWED_SITES = 500;
/** Longest host DNS allows. */
const MAX_HOST_LENGTH = 253;
/** Longest error kept from a failed download. */
const MAX_ERROR_LENGTH = 300;

/** The site blocking is switched for on `url`: its host, for web pages only. */
export function adBlockSite(url: string): string | undefined {
  try {
    const { protocol, hostname } = new URL(url);
    if (protocol !== 'http:' && protocol !== 'https:') return undefined;
    const host = hostname.replace(/\.+$/, '');
    return host && host.length <= MAX_HOST_LENGTH ? host : undefined;
  } catch {
    return undefined;
  }
}

/** A site as a window or the file names it, or undefined when it is not one. */
function cleanSite(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > MAX_HOST_LENGTH) {
    return undefined;
  }
  const site = adBlockSite(`https://${value}/`);
  return site === value ? site : undefined;
}

/** What a window sent, or undefined when it is not an action. */
export function parseAdBlockAction(value: unknown): AdBlockAction | undefined {
  if (typeof value !== 'object' || value === null) return undefined;
  const action = value as Record<string, unknown>;
  if (action.type === 'set-on' && typeof action.on === 'boolean') {
    return { type: 'set-on', on: action.on };
  }
  if (action.type === 'site' && typeof action.blocked === 'boolean') {
    const site = cleanSite(action.site);
    return site ? { type: 'site', site, blocked: action.blocked } : undefined;
  }
  return undefined;
}

/** What the settings file keeps. */
interface Saved {
  on: boolean;
  /** Oldest first. */
  allowed: string[];
}

/** The file's settings; anything unreadable falls back to on, with no site allowed. */
function parseSaved(saved: unknown): Saved {
  const data =
    typeof saved === 'object' && saved !== null
      ? (saved as Record<string, unknown>)
      : {};
  const list = Array.isArray(data.allowed) ? (data.allowed as unknown[]) : [];
  const allowed = new Set<string>();
  // The newest are last, so a file over the limit keeps those.
  for (const value of list.slice(-MAX_ALLOWED_SITES)) {
    const site = cleanSite(value);
    if (site) allowed.add(site);
  }
  return { on: data.on !== false, allowed: [...allowed] };
}

/**
 * The settings, kept through `save`, and the lists' last download, which
 * is not saved here (the engine file's own time says it).
 */
export class AdBlockStore {
  #on: boolean;
  /** Oldest first, so the oldest go first when there are too many. */
  readonly #allowed: Set<string>;
  readonly #save: (data: Saved) => void;
  readonly #listeners = new Set<() => void>();
  #version = 0;
  #listsUpdatedAt: string | null = null;
  #listsError: string | null = null;

  constructor(options: { saved: unknown; save(data: Saved): void }) {
    const saved = parseSaved(options.saved);
    this.#on = saved.on;
    this.#allowed = new Set(saved.allowed);
    this.#save = (data) => options.save(data);
  }

  get on(): boolean {
    return this.#on;
  }

  /** Whether requests from a page at `url` are blocked. */
  blocksOn(url: string): boolean {
    if (!this.#on) return false;
    const site = adBlockSite(url);
    return site !== undefined && !this.#allowed.has(site);
  }

  act(action: AdBlockAction): void {
    if (action.type === 'set-on') {
      if (this.#on === action.on) return;
      this.#on = action.on;
    } else if (action.blocked) {
      if (!this.#allowed.delete(action.site)) return;
    } else {
      // Deleted first, so the newest change is last.
      this.#allowed.delete(action.site);
      this.#allowed.add(action.site);
      for (const oldest of this.#allowed) {
        if (this.#allowed.size <= MAX_ALLOWED_SITES) break;
        this.#allowed.delete(oldest);
      }
    }
    this.#changed(true);
  }

  /** Says the lists were downloaded at `at`, or why they could not be. */
  listsLoaded(result: { at: Date } | { error: string }): void {
    if ('at' in result) {
      this.#listsUpdatedAt = result.at.toISOString();
      this.#listsError = null;
    } else {
      this.#listsError = result.error.slice(0, MAX_ERROR_LENGTH);
    }
    this.#changed(false);
  }

  state(): AdBlockState {
    return {
      version: this.#version,
      on: this.#on,
      allowed: [...this.#allowed].reverse(),
      listsUpdatedAt: this.#listsUpdatedAt,
      listsError: this.#listsError,
    };
  }

  /** Called after any change, in whichever window. */
  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #changed(save: boolean): void {
    this.#version++;
    // Windows hear first: saving can fail, and must not stop that.
    for (const listener of this.#listeners) listener();
    if (save) this.#save({ on: this.#on, allowed: [...this.#allowed] });
  }
}
