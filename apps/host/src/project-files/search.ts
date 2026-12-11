import { MAX_FILE_RESULTS, type FoundFile } from '@ariadne/contracts';
import type { Dirent } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { join } from 'node:path';
import {
  GeneratedFolders,
  NESTED_MARKERS,
  withoutGenerated,
} from './generated.ts';
import { unignoredFiles } from './git-ignore.ts';
import { timed } from './inside.ts';
import { HIDDEN_FOLDERS } from './listing.ts';

/** Most files remembered for one linked folder; a larger one is cut short. */
export const MAX_INDEXED_FILES = 200_000;
/** Most folders a walk outside Git opens. */
const MAX_WALKED_FOLDERS = 20_000;

/** The files of one linked folder, relative to it with `/`. */
export interface FolderFiles {
  files: string[];
  /** The folder held more than was listed. */
  cut: boolean;
}

const childPath = (parent: string, name: string) =>
  parent ? `${parent}/${name}` : name;

/**
 * Notes the markers in one folder of a walk (`at`, relative): its own
 * files, and the nested markers whose first folder is there.
 */
async function noteMarkers(options: {
  root: string;
  at: string;
  dirents: readonly Dirent[];
  generated: GeneratedFolders;
}): Promise<void> {
  const { root, at, dirents, generated } = options;
  const folders = new Set<string>();
  for (const dirent of dirents) {
    if (dirent.isFile()) generated.noteFile(childPath(at, dirent.name));
    else if (dirent.isDirectory()) folders.add(dirent.name.toLowerCase());
  }
  for (const marker of NESTED_MARKERS) {
    const first = marker.slice(0, marker.indexOf('/')).toLowerCase();
    if (!folders.has(first)) continue;
    const path = join(root, at, ...marker.split('/'));
    const found = await timed(stat(path), path).then(
      (info) => info.isFile(),
      () => false,
    );
    if (found) generated.noteFile(childPath(at, marker));
  }
}

/**
 * Every file in a folder outside Git, breadth first, without following
 * links and never opening version-control or generated folders. Throws
 * when the folder itself can't be read.
 */
async function walk(root: string): Promise<FolderFiles> {
  const files: string[] = [];
  const generated = new GeneratedFolders();
  const queue = [''];
  let opened = 0;
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    if (++opened > MAX_WALKED_FOLDERS || files.length >= MAX_INDEXED_FILES)
      return { files: files.slice(0, MAX_INDEXED_FILES), cut: true };
    const folder = join(root, next);
    const dirents = await timed(
      readdir(folder, { withFileTypes: true }),
      folder,
    ).catch((error: unknown) => {
      // An unreadable top must not read as an empty folder.
      if (!next) throw error;
      return [];
    });
    await noteMarkers({ root, at: next, dirents, generated });
    // A marker inside it can make the folder itself generated.
    if (next && generated.isGenerated(next)) continue;
    for (const dirent of dirents) {
      const path = childPath(next, dirent.name);
      if (dirent.isFile()) files.push(path);
      else if (
        dirent.isDirectory() &&
        !HIDDEN_FOLDERS.has(dirent.name) &&
        !generated.isGenerated(path)
      )
        queue.push(path);
    }
  }
  return { files, cut: false };
}

/**
 * The files of a linked folder (`real`, links followed): the ones Git does
 * not ignore when it is in a repository, otherwise every file found. Both
 * leave out generated folders (see `generated.ts`).
 */
export async function filesOf(real: string): Promise<FolderFiles> {
  const fromGit = await unignoredFiles(real);
  if (fromGit === 'outside') return walk(real);
  if (fromGit === 'failed') return { files: [], cut: true };
  const files = withoutGenerated(fromGit);
  return {
    files: files.slice(0, MAX_INDEXED_FILES),
    cut: files.length > MAX_INDEXED_FILES,
  };
}

const nameOf = (within: string) => within.slice(within.lastIndexOf('/') + 1);

/** 0 for the whole name, 1 for its start, 2 for anywhere in it. */
function rank(name: string, query: string): number {
  if (name === query) return 0;
  return name.startsWith(query) ? 1 : 2;
}

/**
 * The files whose name has `query` in it, ignoring case: whole names
 * first, then names that start with it, each the shortest path first.
 */
export function matchFiles(
  folders: readonly { folder: string; files: readonly string[] }[],
  query: string,
): { files: FoundFile[]; more: boolean } {
  const wanted = query.trim().toLowerCase();
  const found: (FoundFile & { rank: number })[] = [];
  for (const { folder, files } of folders) {
    for (const within of files) {
      const name = nameOf(within);
      const lower = name.toLowerCase();
      if (!lower.includes(wanted)) continue;
      const path = join(folder, ...within.split('/'));
      found.push({ name, path, folder, within, rank: rank(lower, wanted) });
    }
  }
  found.sort(
    (a, b) =>
      a.rank - b.rank ||
      a.within.length - b.within.length ||
      a.within.localeCompare(b.within),
  );
  return {
    files: found
      .slice(0, MAX_FILE_RESULTS)
      .map(({ name, path, folder, within }) => ({
        name,
        path,
        folder,
        within,
      })),
    more: found.length > MAX_FILE_RESULTS,
  };
}
