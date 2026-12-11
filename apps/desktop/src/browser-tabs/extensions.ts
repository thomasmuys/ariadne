import { AGENT_PROFILE_ID, isProfileId, MAX_PROFILES } from './profiles.ts';

/**
 * Browser extensions (a password manager, say), added per profile from an
 * unpacked folder or installed from the Chrome Web Store, and shown as
 * buttons at the right of the address bar.
 * Pure: the renderer imports the types and reads the toolbar's state with
 * `toolbarButtons`; main checks what windows send and what the file holds.
 */

/** One extension the user added to a profile. */
export interface BrowserExtension {
  /**
   * The folder it was added from, which names it within its profile. For
   * one from the Chrome Web Store, Ariadne's own folder for it, which holds
   * a folder per version.
   */
  folder: string;
  /** Installed from the Chrome Web Store: it updates by itself, and removing it deletes its files. */
  store: boolean;
  /** Its name and version from its manifest, as last loaded. */
  name: string;
  version: string;
  /** Turned on: it runs in the profile's tabs. */
  on: boolean;
  /** Why it did not load the last time it tried; undefined while it runs or is off. */
  problem: string | undefined;
}

/** Every profile's extensions, in the order added. `version` grows with each change. */
export interface BrowserExtensionsState {
  version: number;
  byProfile: Record<string, BrowserExtension[]>;
}

/** What the extensions file keeps of one extension. */
export type SavedExtension = Omit<BrowserExtension, 'problem'>;
/** What the extensions file keeps: each profile's extensions. */
export type SavedExtensions = Record<string, SavedExtension[]>;

/** What a window asks to change about a profile's extensions. */
export type ExtensionAction =
  /** Asks for a folder and adds the extension in it. */
  | { type: 'add'; profile: string }
  /** Opens the Chrome Web Store in a new tab of the profile, ready to install. */
  | { type: 'store'; profile: string }
  | { type: 'turn'; profile: string; folder: string; on: boolean }
  | { type: 'remove'; profile: string; folder: string };

/** Where Add extensions from the Chrome Web Store leads. */
export const CHROME_WEB_STORE_URL =
  'https://chromewebstore.google.com/category/extensions';

/** Most extensions one profile keeps. */
export const MAX_EXTENSIONS = 20;
/** Longest folder path kept; Windows allows 32,767 but nobody picks one that long. */
export const MAX_FOLDER_LENGTH = 1024;
/** Longest name or version kept from a manifest. */
const MAX_LABEL_LENGTH = 100;
/** Longest reason kept for an extension that did not load. */
export const MAX_PROBLEM_LENGTH = 300;
/** Profiles read from the file: at most `MAX_PROFILES`. */

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isFolder = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= MAX_FOLDER_LENGTH;

/** A profile the user browses in: agents' own never runs extensions. */
const isUserProfile = (value: unknown): value is string =>
  isProfileId(value) && value !== AGENT_PROFILE_ID;

/** A window's message as an `ExtensionAction`, or undefined when it is not one. */
export function parseExtensionAction(
  value: unknown,
): ExtensionAction | undefined {
  if (!isRecord(value) || !isUserProfile(value.profile)) return undefined;
  const { type, profile, folder, on } = value;
  if (type === 'add' || type === 'store') return { type, profile };
  if (!isFolder(folder)) return undefined;
  if (type === 'turn' && typeof on === 'boolean') {
    return { type, profile, folder, on };
  }
  if (type === 'remove') return { type, profile, folder };
  return undefined;
}

/** A name or version as kept: one line, at most `MAX_LABEL_LENGTH` long. */
export function cleanLabel(text: string): string {
  return text.replace(/\s+/g, ' ').trim().slice(0, MAX_LABEL_LENGTH);
}

/**
 * The extensions file as read: each user profile's extensions, with the
 * unreadable entries, repeated folders and anything past the limits left out.
 */
export function parseSavedExtensions(data: unknown): SavedExtensions {
  const saved: SavedExtensions = {};
  if (!isRecord(data) || !isRecord(data.profiles)) return saved;
  const profiles = Object.entries(data.profiles).slice(0, MAX_PROFILES);
  for (const [profile, list] of profiles) {
    if (!isUserProfile(profile) || !Array.isArray(list)) continue;
    const kept: SavedExtension[] = [];
    for (const entry of list.slice(0, MAX_EXTENSIONS)) {
      const extension = parseSavedExtension(entry);
      if (extension && !kept.some((k) => k.folder === extension.folder)) {
        kept.push(extension);
      }
    }
    if (kept.length > 0) saved[profile] = kept;
  }
  return saved;
}

function parseSavedExtension(entry: unknown): SavedExtension | undefined {
  if (!isRecord(entry) || !isFolder(entry.folder)) return undefined;
  const { folder, name, version, on, store } = entry;
  return {
    folder,
    store: store === true,
    name: typeof name === 'string' ? cleanLabel(name) : '',
    version: typeof version === 'string' ? cleanLabel(version) : '',
    on: on !== false,
  };
}

/** How an extension is called in lists: its name, or its folder's last part. */
export function extensionLabel(
  extension: Pick<BrowserExtension, 'name' | 'folder'>,
): string {
  if (extension.name) return extension.name;
  const parts = extension.folder.split(/[\\/]/).filter(Boolean);
  return parts.at(-1) ?? extension.folder;
}

/** One extension's button at the right of the address bar. */
export interface ExtensionButton {
  /** The extension's id, which its icon's address names. */
  id: string;
  /** What it says it does for this tab (its title), shown on hover and read out. */
  title: string;
  /** A few characters it shows on its button (a count), or ''. */
  badge: string;
  /** The badge's background as a CSS colour, or '' for the default. */
  badgeColor: string;
  /** The badge's text colour, black or white to stand out on `badgeColor`, or ''. */
  badgeText: string;
  /** Changes whenever the extension sets a new icon, so the picture reloads. */
  iconVersion: number;
}

/** Chrome extension ids: 32 letters from a to p. */
export const EXTENSION_ID = /^[a-p]{32}$/;
/** Longest title or badge read; Chrome cuts badges to four characters. */
const MAX_TITLE_LENGTH = 200;
const MAX_BADGE_LENGTH = 4;
/** Most buttons read: one per extension in a full profile. */
const MAX_BUTTONS = MAX_EXTENSIONS;

const text = (value: unknown, max: number): string | undefined =>
  typeof value === 'string' ? value.slice(0, max) : undefined;

/** A colour an extension set: `#rgb(a)`, `#rrggbb(aa)` or `[r, g, b, a]` (0–255). */
function channels(value: unknown): number[] | undefined {
  if (typeof value === 'string') {
    if (!/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(value)) return;
    const hex = value.slice(1);
    const pairs =
      hex.length <= 4
        ? [...hex].map((digit) => digit + digit)
        : (hex.match(/../g) ?? []);
    return [...pairs.map((pair) => parseInt(pair, 16)), 255].slice(0, 4);
  }
  if (!Array.isArray(value) || value.length !== 4) return undefined;
  const parts = value.map((part: unknown) =>
    typeof part === 'number' && part >= 0 && part <= 255
      ? Math.round(part)
      : undefined,
  );
  return parts.some((part) => part === undefined)
    ? undefined
    : (parts as number[]);
}

/** The badge's colours: its background and black or white text, whichever reads better. */
function badgeColors(value: unknown): [string, string] | undefined {
  const parts = channels(value);
  if (!parts) return undefined;
  const [r = 0, g = 0, b = 0, a = 255] = parts;
  const linear = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const luminance =
    0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
  // Black wins above the luminance where both contrasts are equal (about 0.18).
  const text = luminance > 0.179 ? '#000' : '#fff';
  return [`rgba(${r}, ${g}, ${b}, ${(a / 255).toFixed(2)})`, text];
}

/**
 * The buttons for tab `tabId` (its page's id), from the extensions' action
 * state as main's extension support reports it: what an extension set for
 * that tab wins over what it set for all tabs. Anything unreadable is left out.
 */
export function toolbarButtons(
  state: unknown,
  tabId: number,
): ExtensionButton[] {
  if (!isRecord(state) || !Array.isArray(state.actions)) return [];
  return state.actions
    .slice(0, MAX_BUTTONS)
    .map((action) => buttonOf(action, tabId))
    .filter((button) => button !== undefined);
}

/** One extension's button for tab `tabId`, or undefined when unreadable. */
function buttonOf(action: unknown, tabId: number): ExtensionButton | undefined {
  if (!isRecord(action) || typeof action.id !== 'string') return undefined;
  if (!EXTENSION_ID.test(action.id)) return undefined;
  const tabs = isRecord(action.tabs) ? action.tabs : {};
  const own = tabs[String(tabId)];
  const forTab = isRecord(own) ? own : {};
  const read = <T>(pick: (from: Record<string, unknown>) => T | undefined) =>
    pick(forTab) ?? pick(action);
  const colors = read((from) => badgeColors(from.color));
  return {
    id: action.id,
    title: read((from) => text(from.title, MAX_TITLE_LENGTH)) ?? '',
    badge: read((from) => text(from.text, MAX_BADGE_LENGTH)) ?? '',
    badgeColor: colors?.[0] ?? '',
    badgeText: colors?.[1] ?? '',
    iconVersion:
      read((from) =>
        typeof from.iconModified === 'number' ? from.iconModified : undefined,
      ) ?? 0,
  };
}

/**
 * Where a button's picture comes from: main's extension support draws the
 * icon the extension set for the tab, 32 pixels across for sharp screens.
 */
export function extensionIconUrl(
  button: Pick<ExtensionButton, 'id' | 'iconVersion'>,
  profile: string,
  tabId: number,
): string {
  const query = new URLSearchParams({
    tabId: String(tabId),
    partition: profile,
    t: String(button.iconVersion),
  });
  return `crx://extension-icon/${button.id}/32/2?${query.toString()}`;
}

/** Whether `url` is one of an extension's own pages, such as its popup. */
export function isExtensionPage(url: string): boolean {
  return url.startsWith('chrome-extension://');
}
