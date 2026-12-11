import { MAX_FOLDER_ENTRIES, type FolderEntry } from '@ariadne/contracts';
import type { Dirent } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import { dirname, join, relative, sep } from 'node:path';
import { isInside } from '../projects.ts';
import { ignoredPaths } from './git-ignore.ts';
import { timed, type Located } from './inside.ts';
import { LeftOutFolders, type SearchRules } from './left-out.ts';
import { childPath, HIDDEN_FOLDERS, noteMarkers } from './search.ts';

const byName = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

/** Folders first, then files, each by name as people sort them. */
function compare(a: FolderEntry, b: FolderEntry): number {
  if (a.kind !== b.kind) return a.kind === 'folder' ? -1 : 1;
  return byName.compare(a.name, b.name);
}

/**
 * What a link inside the folder points at, or undefined when it leads out
 * of the linked folder, nowhere, or to something neither file nor folder.
 */
async function linkKind(
  real: string,
  realFolder: string,
): Promise<FolderEntry['kind'] | undefined> {
  try {
    const target = await timed(realpath(real), real);
    if (!isInside(target, realFolder)) return undefined;
    const info = await timed(stat(target), real);
    if (info.isDirectory()) return 'folder';
    return info.isFile() ? 'file' : undefined;
  } catch {
    return undefined;
  }
}

async function entryOf(
  dirent: Dirent,
  at: Located,
): Promise<FolderEntry | undefined> {
  const { name } = dirent;
  const path = join(at.path, name);
  if (dirent.isDirectory()) {
    return HIDDEN_FOLDERS.has(name)
      ? undefined
      : { name, path, kind: 'folder' };
  }
  if (dirent.isFile()) return { name, path, kind: 'file' };
  if (!dirent.isSymbolicLink()) return undefined;
  const kind = await linkKind(join(at.real, name), at.realFolder);
  return kind && { name, path, kind };
}

/** Where `at` is inside its linked folder, relative with `/`; '' for the top. */
export function withinOf(at: Located): string {
  return relative(at.realFolder, at.real).split(sep).join('/');
}

/** A folder's entries; a hang names `shown`, the path the user knows. */
const readFolder = (real: string, shown = real) =>
  timed(readdir(real, { withFileTypes: true }), shown);

/**
 * Why search leaves out the folder at `at`: whether it is generated (from
 * the project markers beside it and in it), and the user's rule that
 * matches it, if any.
 */
export async function whyLeftOut(
  at: Located,
  rules: SearchRules,
): Promise<{ within: string; generated: boolean; rule: string | undefined }> {
  const within = withinOf(at);
  const leftOut = new LeftOutFolders(rules);
  const parent = within.includes('/') ? dirname(within) : '';
  for (const [where, real] of [
    [parent, dirname(at.real)],
    [within, at.real],
  ] as const) {
    const dirents = await readFolder(real).catch(() => []);
    await noteMarkers({ root: at.realFolder, at: where, dirents, leftOut });
  }
  return {
    within,
    generated: leftOut.markers.isGenerated(within),
    rule: leftOut.ruleFor(within),
  };
}

/**
 * Marks the folders among `entries` that search leaves out, from the
 * linked folder's rules and the project markers in this folder.
 */
async function markLeftOut(
  at: Located,
  dirents: readonly Dirent[],
  entries: FolderEntry[],
  rules: SearchRules,
): Promise<void> {
  const within = withinOf(at);
  const leftOut = new LeftOutFolders(rules);
  await noteMarkers({ root: at.realFolder, at: within, dirents, leftOut });
  for (const entry of entries) {
    if (entry.kind !== 'folder') continue;
    if (leftOut.leavesOutFolder(childPath(within, entry.name)))
      entry.leftOut = true;
  }
}

/**
 * What is in a folder inside a linked folder: folders first, then files,
 * without version-control folders and folders Git ignores. A folder with
 * more than `MAX_FOLDER_ENTRIES` is cut short. Folders search leaves out
 * under `rules` say so.
 */
export async function listFolder(
  at: Located,
  rules: SearchRules,
): Promise<{ entries: FolderEntry[]; truncated: boolean }> {
  const dirents = await readFolder(at.real, at.path);
  const found: FolderEntry[] = [];
  for (const dirent of dirents) {
    const entry = await entryOf(dirent, at);
    if (entry) found.push(entry);
  }
  found.sort(compare);
  const shown = found.slice(0, MAX_FOLDER_ENTRIES);
  const ignored = await ignoredPaths(
    at.real,
    shown.filter((e) => e.kind === 'folder').map((e) => `${e.name}/`),
  );
  const entries = shown.filter(
    (e) => e.kind === 'file' || !ignored.has(`${e.name}/`),
  );
  await markLeftOut(at, dirents, entries, rules);
  return { entries, truncated: found.length > shown.length };
}
