import Database from 'better-sqlite3';
import { statSync } from 'node:fs';
import { basename, extname } from 'node:path';
import type { FileProgress, LogTurn } from './protocol.ts';

/*
 * Tools that keep their usage in a SQLite database of their own (Copilot
 * CLI, Antigravity CLI) rather than a log: opened read-only while the tool
 * may be writing it, and read from the row after the last one read.
 */

/** What a part of a tool's database told. */
export interface DatabasePart {
  turns: LogTurn[];
  /** The row to read from next. */
  next: number;
  /** Rows that could not be read. */
  skipped: number;
}

/** How to read one tool's database. */
export interface DatabaseReader {
  /** The row after the last there is, to tell a database made anew. */
  end(db: Database.Database): number;
  /** The turns in at most `limit` rows from `from`. */
  read(
    db: Database.Database,
    where: { from: number; limit: number; file: string },
  ): DatabasePart;
}

/** Rows read before their turns are sent on. */
const PART_ROWS = 20_000;
/** How long to wait for the tool to finish a write. */
const BUSY_MS = 1_000;

/** Whether the database has `table`: older and newer versions differ. */
export function hasTable(db: Database.Database, table: string): boolean {
  return (
    db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ? LIMIT 1",
      )
      .get(table) !== undefined
  );
}

/**
 * A database's size and time with its write-ahead log's, where new rows
 * land first; undefined when it is gone.
 */
export function databaseStat(
  path: string,
): { size: number; mtimeMs: number } | undefined {
  let main;
  try {
    main = statSync(path);
  } catch {
    return undefined;
  }
  let wal;
  try {
    wal = statSync(`${path}-wal`);
  } catch {
    // No write-ahead log: the database alone holds every row.
    return { size: main.size, mtimeMs: main.mtimeMs };
  }
  return {
    size: main.size + wal.size,
    mtimeMs: Math.max(main.mtimeMs, wal.mtimeMs),
  };
}

/**
 * Reads the rows `progress` has not read yet, a part at a time, handing
 * each part on with how far it got. Only the last part carries the
 * database's size and time, so a read cut short is done again. Says
 * whether it could be read.
 */
export function readDatabase(
  reader: DatabaseReader,
  progress: FileProgress,
  send: (part: DatabasePart, progress: FileProgress) => void,
): boolean {
  const read = { size: progress.size, mtimeMs: progress.mtimeMs };
  const partway = { ...progress, size: -1, mtimeMs: -1 };
  let db: Database.Database | undefined;
  try {
    db = new Database(progress.path, {
      readonly: true,
      fileMustExist: true,
      timeout: BUSY_MS,
    });
    // A database made anew starts its rows over.
    if (reader.end(db) < partway.offset) partway.offset = 0;
    const file = basename(progress.path, extname(progress.path));
    for (;;) {
      const part = reader.read(db, {
        from: partway.offset,
        limit: PART_ROWS,
        file,
      });
      if (part.next <= partway.offset) break;
      partway.offset = part.next;
      send(part, { ...partway });
    }
    send(
      { turns: [], next: partway.offset, skipped: 0 },
      { ...partway, ...read },
    );
    return true;
  } catch {
    // Locked, gone or not a database the reader knows: said, and tried
    // again on the next read, from the last part sent.
    return false;
  } finally {
    db?.close();
  }
}
