import { lstat, readdir, statfs } from 'node:fs/promises';
import { dirname, join } from 'node:path';

/**
 * Measures the real disk for `update-fit.ts`: free space on a drive and the
 * size of the installed app.
 */

/**
 * Bytes this user may still write on the drive that holds `dir`. A folder
 * not made yet (the updater's cache before its first download) is measured
 * at its nearest parent that exists.
 */
export async function freeSpace(dir: string): Promise<number> {
  let at = dir;
  for (;;) {
    try {
      const stats = await statfs(at);
      return stats.bavail * stats.bsize;
    } catch (error) {
      const parent = dirname(at);
      if (parent === at) throw error;
      at = parent;
    }
  }
}

/** An installed Electron app holds a few hundred files; stop well past that. */
const MAX_ENTRIES = 20_000;

/**
 * Bytes in the files under `dir`, links not followed. Undefined when the
 * folder cannot be read or holds more than `maxEntries` entries, which is
 * not an app folder.
 */
export async function folderSize(
  dir: string,
  maxEntries = MAX_ENTRIES,
): Promise<number | undefined> {
  let total = 0;
  let seen = 0;
  const folders = [dir];
  try {
    for (let folder = folders.pop(); folder; folder = folders.pop()) {
      for (const entry of await readdir(folder, { withFileTypes: true })) {
        if (++seen > maxEntries) return undefined;
        const path = join(folder, entry.name);
        if (entry.isDirectory()) folders.push(path);
        else if (entry.isFile()) total += (await lstat(path)).size;
      }
    }
  } catch {
    // An unreadable app folder only means no installed size to show.
    return undefined;
  }
  return total;
}
