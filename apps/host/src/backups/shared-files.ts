import {
  type BackupStatus,
  MAX_BACKED_UP_SHARED_FILES,
  SharedFilesRestored,
  SharedFilesSummary,
} from '@ariadne/contracts';
import Database from 'better-sqlite3';
import {
  copyFile,
  lstat,
  mkdir,
  open,
  opendir,
  realpath,
  rename,
  rm,
  utimes,
} from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { isInside } from '../projects.ts';

/**
 * Each project's shared folder goes into the daily backup (#1078, DECISIONS.md
 * 2026-12-12): its files are added to the backup's own copy of the workspace,
 * in three tables the live workspace never has, so one file per day still
 * holds everything, is encrypted as a whole and is kept and pruned as
 * before. A restore writes them back and drops the tables before the copy is
 * swapped in.
 */

/** `workspace_meta` key, `off` while backups leave shared files out. */
export const SHARED_FILES_KEY = 'backups.sharedFiles';
/** `workspace_meta` key: what the last backup took (`SharedFilesSummary`). */
export const SHARED_SUMMARY_KEY = 'backups.sharedFilesLast';
/** `workspace_meta` key: what the last restore put back (`SharedFilesRestored`). */
const SHARED_RESTORED_KEY = 'backups.sharedFilesRestored';

const FOLDERS = 'backup_shared_folders';
const ENTRIES = 'backup_shared_entries';
const CHUNKS = 'backup_shared_chunks';

/** Files are stored in parts of this size, so no file is read whole into memory. */
const CHUNK_BYTES = 4 * 1024 * 1024;

/** Ends a backup the host is closing for. */
export class BackupStopped extends Error {
  constructor() {
    super('Ariadne is shutting down.');
  }
}

export interface AddOptions {
  now: Date;
  /** True once the backup should end (the host is closing). */
  stopped: () => boolean;
  maxFiles?: number;
  chunkBytes?: number;
}

/**
 * Adds every project's shared folder that is there to the backup copy at
 * `copyPath`, links not followed. A file it cannot read is left out and
 * counted. Throws `BackupStopped` once `stopped` says so.
 */
export async function addSharedFiles(
  copyPath: string,
  options: AddOptions,
): Promise<SharedFilesSummary> {
  const sqlite = new Database(copyPath, { fileMustExist: true });
  const summary: SharedFilesSummary = {
    at: options.now.toISOString(),
    folders: 0,
    files: 0,
    bytes: 0,
    missing: [],
    unread: 0,
  };
  try {
    makeTables(sqlite);
    const writer = new Writer(sqlite, options.chunkBytes ?? CHUNK_BYTES);
    for (const { path, names } of sharedFoldersIn(sqlite)) {
      const info = await lstat(path).catch(() => undefined);
      if (info?.isDirectory()) {
        summary.folders += 1;
        await addFolder(writer, path, summary, options);
      } else summary.missing.push(...names);
    }
  } finally {
    sqlite.close();
  }
  return summary;
}

function makeTables(sqlite: Database.Database): void {
  // A scratch copy: losing it to a crash costs nothing.
  sqlite.pragma('journal_mode = MEMORY');
  sqlite.pragma('synchronous = OFF');
  sqlite.exec(`
    CREATE TABLE ${FOLDERS} (id INTEGER PRIMARY KEY, path TEXT NOT NULL);
    CREATE TABLE ${ENTRIES} (
      id INTEGER PRIMARY KEY,
      folder_id INTEGER NOT NULL,
      path TEXT NOT NULL,
      is_folder INTEGER NOT NULL,
      bytes INTEGER NOT NULL,
      modified TEXT NOT NULL
    );
    CREATE TABLE ${CHUNKS} (
      entry_id INTEGER NOT NULL,
      n INTEGER NOT NULL,
      data BLOB NOT NULL,
      PRIMARY KEY (entry_id, n)
    );
  `);
}

/** Adds one shared folder's files and folders, counting them in `summary`. */
async function addFolder(
  writer: Writer,
  path: string,
  summary: SharedFilesSummary,
  { now, stopped, maxFiles = MAX_BACKED_UP_SHARED_FILES }: AddOptions,
): Promise<void> {
  const folderId = writer.folder(path);
  const folders = [''];
  for (let at = folders.pop(); at !== undefined; at = folders.pop()) {
    const relative = at;
    // A folder it may not read is left out.
    const dir = await opendir(join(path, ...splitPath(relative))).catch(
      () => undefined,
    );
    // Leaving the loop by a throw closes the folder.
    for await (const entry of dir ?? []) {
      if (stopped()) throw new BackupStopped();
      const child = relative ? `${relative}/${entry.name}` : entry.name;
      if (entry.isDirectory()) {
        writer.entry({ folderId, path: child, isFolder: true, modified: now });
        folders.push(child);
      } else if (!entry.isFile()) continue;
      else if (summary.files >= maxFiles) summary.unread += 1;
      else count(summary, await writer.file(folderId, path, child));
    }
  }
}

/** Counts a file `Writer.file` copied (its size), or could not read (undefined). */
function count(summary: SharedFilesSummary, bytes: number | undefined): void {
  if (bytes === undefined) {
    summary.unread += 1;
    return;
  }
  summary.files += 1;
  summary.bytes += bytes;
}

/** Writes folders, entries and file parts into a backup copy. */
class Writer {
  readonly #sqlite: Database.Database;
  readonly #chunkBytes: number;
  readonly #addFolder: Database.Statement<[string]>;
  readonly #addEntry: Database.Statement<
    [number, string, number, number, string]
  >;
  readonly #setBytes: Database.Statement<[number, number]>;
  readonly #addChunk: Database.Statement<[number, number, Buffer]>;

  constructor(sqlite: Database.Database, chunkBytes: number) {
    this.#sqlite = sqlite;
    this.#chunkBytes = chunkBytes;
    this.#addFolder = sqlite.prepare(
      `INSERT INTO ${FOLDERS} (path) VALUES (?)`,
    );
    this.#addEntry = sqlite.prepare(
      `INSERT INTO ${ENTRIES} (folder_id, path, is_folder, bytes, modified) VALUES (?, ?, ?, ?, ?)`,
    );
    this.#setBytes = sqlite.prepare(
      `UPDATE ${ENTRIES} SET bytes = ? WHERE id = ?`,
    );
    this.#addChunk = sqlite.prepare(
      `INSERT INTO ${CHUNKS} (entry_id, n, data) VALUES (?, ?, ?)`,
    );
  }

  folder(path: string): number {
    return Number(this.#addFolder.run(path).lastInsertRowid);
  }

  entry({
    folderId,
    path,
    isFolder,
    modified,
  }: {
    folderId: number;
    path: string;
    isFolder: boolean;
    modified: Date;
  }): number {
    return Number(
      this.#addEntry.run(
        folderId,
        path,
        isFolder ? 1 : 0,
        0,
        modified.toISOString(),
      ).lastInsertRowid,
    );
  }

  /** Copies one file in parts; its size, or undefined when it could not be read. */
  async file(
    folderId: number,
    folder: string,
    relative: string,
  ): Promise<number | undefined> {
    let handle;
    let id: number | undefined;
    try {
      handle = await open(join(folder, ...splitPath(relative)), 'r');
      const info = await handle.stat();
      id = this.entry({
        folderId,
        path: relative,
        isFolder: false,
        modified: info.mtime,
      });
      const buffer = Buffer.alloc(Math.min(this.#chunkBytes, info.size || 1));
      let bytes = 0;
      for (let n = 0; ; n++) {
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
        if (bytesRead === 0) break;
        // Bound as a copy, so the buffer can be read into again.
        this.#addChunk.run(id, n, buffer.subarray(0, bytesRead));
        bytes += bytesRead;
      }
      this.#setBytes.run(bytes, id);
      return bytes;
    } catch {
      if (id !== undefined) {
        this.#sqlite
          .prepare(`DELETE FROM ${CHUNKS} WHERE entry_id = ?`)
          .run(id);
        this.#sqlite.prepare(`DELETE FROM ${ENTRIES} WHERE id = ?`).run(id);
      }
      return undefined;
    } finally {
      await handle?.close().catch(() => undefined);
    }
  }
}

/** Each shared folder a workspace names once, with the projects that share it. */
function sharedFoldersIn(
  sqlite: Database.Database,
): { path: string; names: string[] }[] {
  const rows = sqlite
    .prepare<[], { path: string; name: string }>(
      `SELECT c.shared_folder AS path, p.name AS name
         FROM project_context c JOIN projects p ON p.id = c.project_id
        WHERE c.shared_folder IS NOT NULL
        ORDER BY p.position, p.name`,
    )
    .all();
  const byPath = new Map<string, string[]>();
  for (const { path, name } of rows) {
    const names = byPath.get(path) ?? [];
    names.push(name);
    byPath.set(path, names);
  }
  return [...byPath].map(([path, names]) => ({ path, names }));
}

/** A stored relative path's parts: stored paths use `/` on every system. */
function splitPath(relative: string): string[] {
  return relative === '' ? [] : relative.split('/');
}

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
 * each project's shared folder, points a project whose folder had to go
 * elsewhere at the new place, notes what was done in the copy's
 * `workspace_meta` and drops the backup's tables. A file that is there
 * already and differs is moved to `keepIn` first; nothing else in the
 * folders is touched. A file it cannot write is counted, never thrown.
 * Returns undefined for a backup without shared files.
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
    const folders = sqlite
      .prepare<[], { id: number; path: string }>(
        `SELECT id, path FROM ${FOLDERS} ORDER BY id`,
      )
      .all();
    for (const folder of folders) await restoreFolder(restore, folder);
    sqlite
      .prepare(
        'INSERT INTO workspace_meta (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value',
      )
      .run(SHARED_RESTORED_KEY, JSON.stringify(result));
    dropTables(sqlite);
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
  folder: { id: number; path: string },
): Promise<void> {
  const { sqlite, reader, result, taken } = restore;
  const entries = reader.entries(folder.id);
  const name = namesFor(sqlite, folder.path)[0] ?? basename(folder.path);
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
  if (target.path !== folder.path)
    sqlite
      .prepare(
        'UPDATE project_context SET shared_folder = ? WHERE shared_folder = ?',
      )
      .run(target.path, folder.path);
  const kept = join(
    restore.keepIn,
    keptName(basename(target.path), restore.keptNames),
  );
  for (const entry of entries) {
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
        .restore(entry, dest, join(kept, ...parts), target.real)
        .catch(() => 'failed' as const);
      if (done === 'failed') result.failed += 1;
      else result.files += 1;
      if (done === 'kept') result.keptIn = restore.keepIn;
    }
  }
}

/**
 * Drops a backup copy's shared files, so the live workspace never carries
 * them; for a restore that does not put them back.
 */
export function dropSharedFiles(stagedPath: string): void {
  const sqlite = new Database(stagedPath, { fileMustExist: true });
  try {
    if (hasSharedFiles(sqlite)) dropTables(sqlite);
  } finally {
    sqlite.close();
  }
}

function dropTables(sqlite: Database.Database): void {
  sqlite.exec(
    `DROP TABLE IF EXISTS ${CHUNKS}; DROP TABLE IF EXISTS ${ENTRIES}; DROP TABLE IF EXISTS ${FOLDERS};`,
  );
  // The files' pages would otherwise stay in the workspace as free space.
  sqlite.exec('VACUUM');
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

function namesFor(sqlite: Database.Database, path: string): string[] {
  return sqlite
    .prepare<[string], string>(
      `SELECT p.name FROM project_context c JOIN projects p ON p.id = c.project_id
        WHERE c.shared_folder = ? ORDER BY p.position, p.name`,
    )
    .pluck()
    .all(path);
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
      const handle = await open(partial, 'w');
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

/** The shared files part of `BackupStatus`, from the workspace's own meta. */
export function sharedFilesStatus(
  meta: (key: string) => string | null,
): BackupStatus['sharedFiles'] {
  return {
    on: meta(SHARED_FILES_KEY) !== 'off',
    last: SharedFilesSummary.nullable()
      .catch(null)
      .parse(json(meta(SHARED_SUMMARY_KEY))),
    restored: SharedFilesRestored.nullable()
      .catch(null)
      .parse(json(meta(SHARED_RESTORED_KEY))),
  };
}

/** `text` read as JSON; null for none or for text that is not JSON. */
function json(text: string | null): unknown {
  if (text === null) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}
