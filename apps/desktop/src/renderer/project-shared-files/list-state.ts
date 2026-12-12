import type {
  SharedEntry,
  SharedFolderState,
  SharedListing,
} from '@ariadne/contracts';
import { sizeText } from '../mail/attachments.ts';
import { plural } from '../plural.ts';

/*
 * What the shared files list shows and which rows are picked, worked out
 * without the page: the list only draws it.
 */

/** One step of the path above the list: a folder to go back to. */
export interface Crumb {
  name: string;
  path: string;
}

/** The separator `path` uses: `\` on Windows, `/` elsewhere. */
function separatorOf(path: string): string {
  return /^[a-zA-Z]:\\|^\\\\/.test(path) ? '\\' : '/';
}

/**
 * The folders from the shared folder down to `path`, each to go back to:
 * `Game › shots › June`. The shared folder is named by its own name.
 */
export function crumbs(root: string, path: string): Crumb[] {
  const sep = separatorOf(root);
  const rootName =
    root
      .split(/[\\/]+/)
      .filter(Boolean)
      .at(-1) ?? root;
  const trail: Crumb[] = [{ name: rootName, path: root }];
  if (path.length <= root.length) return trail;
  const rest = path
    .slice(root.length)
    .split(/[\\/]+/)
    .filter(Boolean);
  let at = root;
  for (const name of rest) {
    at = at.endsWith(sep) ? `${at}${name}` : `${at}${sep}${name}`;
    trail.push({ name, path: at });
  }
  return trail;
}

/** The folder above `path` inside the shared folder, or undefined at its top. */
export function parentOf(root: string, path: string): string | undefined {
  const trail = crumbs(root, path);
  return trail.at(-2)?.path;
}

const day = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
});
const dayInYear = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
});
const time = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
  minute: '2-digit',
});

/** When a file came in: `14:05` today, `3 Dec` this year, `3 Dec 2025` before. */
export function addedText(iso: string, now = new Date()): string {
  const at = new Date(iso);
  if (at.toDateString() === now.toDateString()) return time.format(at);
  return at.getFullYear() === now.getFullYear()
    ? day.format(at)
    : dayInYear.format(at);
}

/** What a row says after its name: the size of a file, or `Folder`. */
export function detailText(entry: SharedEntry): string {
  return entry.kind === 'folder' ? 'Folder' : sizeText(entry.size ?? 0);
}

/** What a row's button is called for screen readers. */
export function rowName(entry: SharedEntry): string {
  const kind = entry.kind === 'folder' ? 'folder' : detailText(entry);
  return `${entry.name}, ${kind}${entry.new ? ', new' : ''}`;
}

/** `2 items`, `report.pdf`: what a Delete names in its notice. */
export function itemsText(entries: readonly SharedEntry[]): string {
  const [only] = entries;
  return entries.length === 1 && only
    ? only.name
    : plural(entries.length, 'item');
}

/**
 * The name a pasted picture gets: `Screenshot 2026-12-12 at 13.04.05`, in
 * the words macOS uses, without characters Windows refuses.
 */
export function pictureName(at = new Date()): string {
  const two = (n: number) => String(n).padStart(2, '0');
  const date = `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}`;
  const clock = `${two(at.getHours())}.${two(at.getMinutes())}.${two(at.getSeconds())}`;
  return `Screenshot ${date} at ${clock}`;
}

/** Which rows are picked, and the one the keys are on. */
export interface Picked {
  /** Paths of the picked rows. */
  paths: ReadonlySet<string>;
  /** The row the keys are on, if any. */
  cursor: string | undefined;
  /** Where a Shift range starts. */
  anchor: string | undefined;
}

export const NOTHING_PICKED: Picked = {
  paths: new Set(),
  cursor: undefined,
  anchor: undefined,
};

/** Picks `path` alone: a plain click, or the arrows. */
export function pickOnly(path: string): Picked {
  return { paths: new Set([path]), cursor: path, anchor: path };
}

/** Adds `path` to the picked rows, or takes it out: Ctrl+click, Ctrl+Space. */
export function togglePick(picked: Picked, path: string): Picked {
  const paths = new Set(picked.paths);
  if (paths.has(path)) paths.delete(path);
  else paths.add(path);
  return { paths, cursor: path, anchor: path };
}

/** Picks every row from the anchor to `path`: Shift+click, Shift+arrows. */
export function pickRange(
  entries: readonly SharedEntry[],
  picked: Picked,
  path: string,
): Picked {
  const at = entries.findIndex((entry) => entry.path === path);
  const from = entries.findIndex((entry) => entry.path === picked.anchor);
  if (at < 0) return picked;
  const start = from < 0 ? at : from;
  const [low, high] = start <= at ? [start, at] : [at, start];
  const paths = new Set(
    entries.slice(low, high + 1).map((entry) => entry.path),
  );
  return { paths, cursor: path, anchor: entries[start]?.path };
}

/** Every row picked: Ctrl+A. */
export function pickAll(
  entries: readonly SharedEntry[],
  picked: Picked,
): Picked {
  return {
    paths: new Set(entries.map((entry) => entry.path)),
    cursor: picked.cursor ?? entries[0]?.path,
    anchor: picked.anchor ?? entries[0]?.path,
  };
}

/**
 * The row `step` rows from the cursor (Down 1, Up -1, Home and End as
 * ±Infinity), kept inside the list; the first row when none has the keys.
 */
export function rowAfter(
  entries: readonly SharedEntry[],
  cursor: string | undefined,
  step: number,
): string | undefined {
  if (entries.length === 0) return undefined;
  const at = entries.findIndex((entry) => entry.path === cursor);
  if (at < 0) return entries[0]?.path;
  const next = Math.min(entries.length - 1, Math.max(0, at + step));
  return entries[next]?.path;
}

/**
 * The picked rows as the list holds them now, in its order: rows that went
 * (deleted, renamed outside Ariadne) drop out.
 */
export function pickedEntries(
  entries: readonly SharedEntry[],
  picked: Picked,
): SharedEntry[] {
  return entries.filter((entry) => picked.paths.has(entry.path));
}

/** The picked rows that are still listed, with the cursor kept only if it is. */
export function keepPicked(
  entries: readonly SharedEntry[],
  picked: Picked,
): Picked {
  const listed = new Set(entries.map((entry) => entry.path));
  const keep = (path: string | undefined) =>
    path !== undefined && listed.has(path) ? path : undefined;
  return {
    paths: new Set([...picked.paths].filter((path) => listed.has(path))),
    cursor: keep(picked.cursor),
    anchor: keep(picked.anchor),
  };
}

/** What a key does in the list. */
export type ListKey =
  | { kind: 'move'; step: number; extend: boolean }
  | { kind: 'toggle' }
  | { kind: 'all' }
  | { kind: 'open' }
  | { kind: 'reveal' }
  | { kind: 'up' }
  | { kind: 'rename' }
  | { kind: 'delete' }
  | { kind: 'newFolder' };

const STEPS = new Map<string, number>([
  ['ArrowDown', 1],
  ['ArrowUp', -1],
  ['PageDown', 10],
  ['PageUp', -10],
  ['Home', -Infinity],
  ['End', Infinity],
]);

/** Keys with no modifier, and what they do. */
const PLAIN = new Map<string, ListKey>([
  ['Enter', { kind: 'open' }],
  ['Backspace', { kind: 'up' }],
  ['F2', { kind: 'rename' }],
  ['Delete', { kind: 'delete' }],
]);

/** Keys with Ctrl (Cmd on macOS) and no Shift or Alt, by lower-case key. */
const WITH_MOD = new Map<string, ListKey>([
  ['a', { kind: 'all' }],
  [' ', { kind: 'toggle' }],
  // Cmd+Backspace is the Finder's Move to Trash.
  ['backspace', { kind: 'delete' }],
]);

/**
 * What a key pressed in the list does, or undefined for a key it leaves
 * alone. `mod` is Ctrl, or Cmd on macOS.
 */
export function listKey(key: {
  key: string;
  mod: boolean;
  shift: boolean;
  alt: boolean;
}): ListKey | undefined {
  const name = key.key.toLowerCase();
  // Ctrl+Shift+N is New window: a new folder takes Ctrl+Alt+N.
  if (key.mod && key.alt)
    return name === 'n' ? { kind: 'newFolder' } : undefined;
  if (key.alt) return key.key === 'ArrowUp' ? { kind: 'up' } : undefined;
  if (key.mod) return key.shift ? undefined : WITH_MOD.get(name);
  const step = STEPS.get(key.key);
  if (step !== undefined) return { kind: 'move', step, extend: key.shift };
  if (key.shift) return key.key === 'Enter' ? { kind: 'reveal' } : undefined;
  return PLAIN.get(key.key);
}

/** What the list says instead of rows: none yet, gone, loading, failed, empty. */
export function statusText(
  shared: SharedFolderState | undefined,
  listing: SharedListing | undefined,
  failed: string | undefined,
): string {
  if (failed !== undefined) return `Couldn’t read the folder: ${failed}`;
  if (!shared || (shared.state === 'ready' && !listing)) return 'Loading…';
  if (shared.state === 'none')
    return 'No shared folder yet. Make one, and you and agents can put files there.';
  if (shared.state === 'missing')
    return `The shared folder ${shared.path} wasn’t found.`;
  if (listing?.entries.length === 0) return 'This folder is empty.';
  return listing?.truncated
    ? 'Showing the first 2,000. Open the folder to see the rest.'
    : '';
}
