import type { SharedFilesRestored } from '@ariadne/contracts';
import Database from 'better-sqlite3';
import {
  copyFile,
  lstat,
  mkdir,
  open,
  realpath,
  rename,
  rm,
  stat,
  utimes,
} from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { isInside } from '../projects.ts';
import { CHUNKS, ENTRIES, FOLDERS, splitPath } from './shared-files.ts';

/*
 * Restoring the shared files a backup holds (#1078; how they are stored is
 * in `shared-files.ts`).
 */

/**
 * A stored relative path's parts, or undefined when one could leave its
 * folder or is not a name this system takes. Backups sit in folders others
 * can write to, so nothing read from one is trusted.
 */
function safeParts(relative: string): string[] | undefined {
  const parts = splitPath(relative);
  if (parts.length === 0) return undefined;
  const bad = (part: string) =>
    part === '' ||
    part === '.' ||
    part === '..' ||
    part.includes('\0') ||
    (process.platform === 'win32' && /[\\:]/.test(part));
  return parts.some(bad) ? undefined : parts;
}

export interface RestoreOptions {
  /** Where the folder a backup kept at `path` goes back (`SharedFolders.restorePlace`). */
  place: (
    path: string,
    name: string,
    taken: readonly string[],
  ) => Promise<string>;
  /** Where files the restore replaces are moved. */
  keepIn: string;
  now: Date;
}

/**
 * Writes the shared files the backup copy at `stagedPath` holds back into
 * each project's shared folder and points a project whose folder had to go
 * elsewhere at the new place. A file that is there already and differs is
 * moved to `keepIn` first; nothing else in the folders is touched. A file
 * it cannot write is counted, never thrown. The backup's tables stay:
 * `compactCopy` drops them. Returns undefined for a backup without shared
 * files.
 */
export async function restoreSharedFiles(
  stagedPath: string,
  options: RestoreOptions,
): Promise<SharedFilesRestored | undefined> {
  const sqlite = new Database(stagedPath, { fileMustExist: true });
  try {
    if (!hasSharedFiles(sqlite)) return undefined;
    const result: SharedFilesRestored = {
      at: options.now.toISOString(),
      files: 0,
      failed: 0,
      keptIn: null,
    };
    const restore: FolderRestore = {
      sqlite,
      reader: new Reader(sqlite),
      result,
      taken: [],
      keptNames: new Set(),
      ...options,
    };
    // Each folder's projects, read before any is pointed elsewhere.
    const folders = await Promise.all(
      sqlite
        .prepare<[], { id: number; path: string }>(
          `SELECT id, path FROM ${FOLDERS} ORDER BY id`,
        )
        .all()
        .map(async (folder) => ({
          ...folder,
          projects: projectsOf(sqlite, folder.path),
          here: await stat(folder.path).then(
            (info) => info.isDirectory(),
            () => false,
          ),
        })),
    );
    // Folders still where they were go first, so one from elsewhere
    // never takes their place.
    folders.sort((a, b) => Number(b.here) - Number(a.here));
    for (const folder of folders) await restoreFolder(restore, folder);
    return result;
  } finally {
    sqlite.close();
  }
}

/** One restore's state, shared by its folders. */
interface FolderRestore extends RestoreOptions {
  sqlite: Database.Database;
  reader: Reader;
  result: SharedFilesRestored;
  /** The folders already placed. */
  taken: string[];
  /** The names used in `keepIn`. */
  keptNames: Set<string>;
}

/** Puts one shared folder back where `place` says, counting in `result`. */
async function restoreFolder(
  restore: FolderRestore,
  folder: {
    id: number;
    path: string;
    projects: { id: string; name: string }[];
  },
): Promise<void> {
  const { sqlite, reader, result, taken } = restore;
  const entries = reader.entries(folder.id);
  const name = folder.projects[0]?.name ?? basename(folder.path);
  const target = await restore
    .place(folder.path, name, taken)
    .then(async (path) => {
      await mkdir(path, { recursive: true });
      return { path, real: await realpath(path) };
    })
    .catch(() => undefined);
  if (target === undefined) {
    result.failed += entries.filter((entry) => !entry.isFolder).length;
    return;
  }
  taken.push(target.path);
  if (target.path !== folder.path) {
    const point = sqlite.prepare(
      'UPDATE project_context SET shared_folder = ? WHERE project_id = ?',
    );
    for (const project of folder.projects) point.run(target.path, project.id);
  }
  const kept = join(
    restore.keepIn,
    keptName(basename(target.path), restore.keptNames),
  );
  for (const entry of entries)
    await restoreEntry(restore, entry, { ...target, kept });
}

function hasSharedFiles(sqlite: Database.Database): boolean {
  const found = sqlite
    .prepare(
      "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name IN (?, ?, ?)",
    )
    .pluck()
    .get(FOLDERS, ENTRIES, CHUNKS);
  return found === 3;
}

function projectsOf(
  sqlite: Database.Database,
  path: string,
): { id: string; name: string }[] {
  return sqlite
    .prepare<[string], { id: string; name: string }>(
      `SELECT p.id, p.name FROM project_context c JOIN projects p ON p.id = c.project_id
        WHERE c.shared_folder = ? ORDER BY p.position, p.name`,
    )
    .all(path);
}

/**
 * Puts one file or folder back inside `target` (its path and real path),
 * moving a file it replaces under `kept`, counting in `result`.
 */
async function restoreEntry(
  { reader, result, keepIn }: FolderRestore,
  entry: Entry,
  target: { path: string; real: string; kept: string },
): Promise<void> {
  const parts = safeParts(entry.path);
  const dest = parts && join(target.path, ...parts);
  if (!parts || !dest || !isInside(dest, target.path)) {
    if (!entry.isFolder) result.failed += 1;
  } else if (entry.isFolder) {
    // Entries come parents first, so only the last part is new.
    if (await within(dirname(dest), target.real))
      await mkdir(dest).catch(() => undefined);
  } else {
    const done = await reader
      .restore(entry, dest, join(target.kept, ...parts), target.real)
      .catch(() => 'failed' as const);
    if (done === 'failed') result.failed += 1;
    else result.files += 1;
    if (done === 'kept') result.keptIn = keepIn;
  }
}

/** `name`, or `name 2` and on when another folder of the same restore has it. */
function keptName(name: string, used: Set<string>): string {
  let kept = name || 'Shared files';
  for (let n = 2; used.has(kept); n++) kept = `${name} ${n}`;
  used.add(kept);
  return kept;
}

interface Entry {
  id: number;
  path: string;
  isFolder: boolean;
  bytes: number;
  modified: string;
}

/** Reads files back out of a backup copy. */
class Reader {
  readonly #entries: Database.Statement<[number], Entry>;
  readonly #chunk: Database.Statement<[number, number], Buffer>;

  constructor(sqlite: Database.Database) {
    this.#entries = sqlite.prepare<[number], Entry>(
      `SELECT id, path, is_folder = 1 AS isFolder, bytes, modified
         FROM ${ENTRIES} WHERE folder_id = ? ORDER BY path`,
    );
    this.#chunk = sqlite
      .prepare<[number, number], Buffer>(
        `SELECT data FROM ${CHUNKS} WHERE entry_id = ? AND n = ?`,
      )
      .pluck();
  }

  entries(folderId: number): Entry[] {
    return this.#entries
      .all(folderId)
      .map((entry) => ({ ...entry, isFolder: Boolean(entry.isFolder) }));
  }

  /**
   * Writes `entry` to `dest`, moving what is there to `keep` unless it is
   * the same file. `inside` is the shared folder's real path, which `dest`
   * must stay in. Says whether it wrote, kept the old one or found it the same.
   */
  async restore(
    entry: Entry,
    dest: string,
    keep: string,
    inside: string,
  ): Promise<'written' | 'kept' | 'same'> {
    const there = await lstat(dest).catch(() => undefined);
    if (there?.isFile() && there.size === entry.bytes) {
      if (await this.#same(entry, dest)) return 'same';
    }
    if (!(await within(dirname(dest), inside)))
      throw new Error('Outside its shared folder');
    const partial = join(dirname(dest), `.${basename(dest)}.restoring`);
    try {
      // Made anew, so a link left under its name is not written through.
      await rm(partial, { force: true });
      const handle = await open(partial, 'wx');
      try {
        for (let n = 0; ; n++) {
          const data = this.#chunk.get(entry.id, n);
          if (data === undefined) break;
          await handle.write(data);
        }
      } finally {
        await handle.close();
      }
      const modified = new Date(entry.modified);
      if (!Number.isNaN(modified.getTime()))
        await utimes(partial, modified, modified).catch(() => undefined);
      if (there) await moveAside(dest, keep);
      await rename(partial, dest);
    } catch (error) {
      await rm(partial, { force: true }).catch(() => undefined);
      throw error;
    }
    return there ? 'kept' : 'written';
  }

  /** Whether the file at `path` holds exactly `entry`'s bytes. */
  async #same(entry: Entry, path: string): Promise<boolean> {
    const handle = await open(path, 'r').catch(() => undefined);
    if (!handle) return false;
    try {
      for (let n = 0; ; n++) {
        const data = this.#chunk.get(entry.id, n);
        if (data === undefined) return true;
        const buffer = Buffer.alloc(data.length);
        const { bytesRead } = await handle.read(buffer, 0, data.length, null);
        if (bytesRead !== data.length || !buffer.equals(data)) return false;
      }
    } finally {
      await handle.close();
    }
  }
}

/**
 * Whether folder `path` is there and really inside `real`, the shared
 * folder's real path: a link inside the folder must not lead a write out.
 */
async function within(path: string, real: string): Promise<boolean> {
  const resolved = await realpath(path).catch(() => undefined);
  return resolved !== undefined && isInside(resolved, real);
}

/** Moves `path` to `to`, copying when they are on different drives. */
async function moveAside(path: string, to: string): Promise<void> {
  await mkdir(dirname(to), { recursive: true });
  try {
    await rename(path, to);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    await copyFile(path, to);
    await rm(path);
  }
}
