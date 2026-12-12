import {
  type BackupStatus,
  MAX_BACKED_UP_SHARED_FILES,
  SharedFilesRestored,
  SharedFilesSummary,
} from '@ariadne/contracts';
import Database from 'better-sqlite3';
import { open, opendir, stat } from 'node:fs/promises';
import { join } from 'node:path';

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
export const SHARED_RESTORED_KEY = 'backups.sharedFilesRestored';

export const FOLDERS = 'backup_shared_folders';
export const ENTRIES = 'backup_shared_entries';
export const CHUNKS = 'backup_shared_chunks';
/** The tables only backup copies have, children first. */
export const SHARED_TABLES = [CHUNKS, ENTRIES, FOLDERS] as const;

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
      // The folder itself may be a link (into Dropbox, a junction); links
      // inside it are not followed.
      const info = await stat(path).catch(() => undefined);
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
      else count(summary, await writer.file(folderId, path, child, stopped));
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
    stopped: () => boolean,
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
        if (stopped()) throw new BackupStopped();
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
        if (bytesRead === 0) break;
        // Bound as a copy, so the buffer can be read into again.
        this.#addChunk.run(id, n, buffer.subarray(0, bytesRead));
        bytes += bytesRead;
      }
      this.#setBytes.run(bytes, id);
      return bytes;
    } catch (error) {
      if (error instanceof BackupStopped) throw error;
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
export function splitPath(relative: string): string[] {
  return relative === '' ? [] : relative.split('/');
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
