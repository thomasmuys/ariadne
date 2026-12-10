import { MAX_FOLDER_ENTRIES, type FolderEntry } from '@ariadne/contracts';
import type { Dirent } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { isInside } from '../projects.ts';
import { ignoredPaths } from './git-ignore.ts';
import { timed, type Located } from './inside.ts';

/** Version-control folders: never shown, never searched. */
export const HIDDEN_FOLDERS = new Set(['.git', '.hg', '.svn']);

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

/**
 * What is in a folder inside a linked folder: folders first, then files,
 * without version-control folders and folders Git ignores. A folder with
 * more than `MAX_FOLDER_ENTRIES` is cut short.
 */
export async function listFolder(
  at: Located,
): Promise<{ entries: FolderEntry[]; truncated: boolean }> {
  const dirents = await timed(
    readdir(at.real, { withFileTypes: true }),
    at.path,
  );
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
  return {
    entries: shown.filter(
      (e) => e.kind === 'file' || !ignored.has(`${e.name}/`),
    ),
    truncated: found.length > shown.length,
  };
}
