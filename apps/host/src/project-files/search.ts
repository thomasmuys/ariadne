import { MAX_FILE_RESULTS, type FoundFile } from '@ariadne/contracts';
import { readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { unignoredFiles } from './git-ignore.ts';
import { timed } from './inside.ts';
import { HIDDEN_FOLDERS } from './listing.ts';

/** Most files remembered for one linked folder; a larger one is cut short. */
export const MAX_INDEXED_FILES = 200_000;
/** Most folders a walk outside Git opens. */
const MAX_WALKED_FOLDERS = 20_000;
/** Folders a walk outside Git skips: always large, never what is wanted. */
const SKIPPED_FOLDERS = new Set([...HIDDEN_FOLDERS, 'node_modules']);

/** The files of one linked folder, relative to it with `/`. */
export interface FolderFiles {
  files: string[];
  /** The folder held more than was listed. */
  cut: boolean;
}

/**
 * Every file in a folder outside Git, breadth first, without following
 * links and skipping version-control and package folders.
 */
async function walk(root: string): Promise<FolderFiles> {
  const files: string[] = [];
  const queue = [''];
  let opened = 0;
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    if (++opened > MAX_WALKED_FOLDERS || files.length >= MAX_INDEXED_FILES)
      return { files: files.slice(0, MAX_INDEXED_FILES), cut: true };
    const folder = join(root, next);
    const dirents = await timed(
      readdir(folder, { withFileTypes: true }),
      folder,
    ).catch(() => []);
    for (const dirent of dirents) {
      const path = next ? `${next}/${dirent.name}` : dirent.name;
      if (dirent.isFile()) files.push(path);
      else if (dirent.isDirectory() && !SKIPPED_FOLDERS.has(dirent.name))
        queue.push(path);
    }
  }
  return { files, cut: false };
}

/**
 * The files of a linked folder (`real`, links followed): the ones Git does
 * not ignore when it is in a repository, otherwise every file found.
 */
export async function filesOf(real: string): Promise<FolderFiles> {
  const fromGit = await unignoredFiles(real);
  if (fromGit === 'outside') return walk(real);
  if (fromGit === 'failed') return { files: [], cut: true };
  return {
    files: fromGit.slice(0, MAX_INDEXED_FILES),
    cut: fromGit.length > MAX_INDEXED_FILES,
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
