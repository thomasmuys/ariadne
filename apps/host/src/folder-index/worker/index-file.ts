import type { LeftOutFiles } from '@ariadne/contracts';
import Database from 'better-sqlite3';
import type { FileText, LeftOutReason } from './read-text.ts';

/** Bump to rebuild every index file after a change to its tables. */
const SCHEMA_VERSION = 1;

/**
 * The text index of one linked folder. `text` is a contentless FTS5 table
 * with the trigram tokenizer: it keeps no copy of the text, only which files
 * hold which three-letter pieces, so it answers with candidate files that
 * are then read from disk. `files` holds each file's size and modified time
 * to tell what changed, and why a file's text is left out.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL UNIQUE,
  size INTEGER NOT NULL,
  mtime REAL NOT NULL,
  left_out TEXT
);
CREATE VIRTUAL TABLE IF NOT EXISTS text USING fts5(
  body, content='', contentless_delete=1, tokenize='trigram', detail='none'
);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
`;

/** What the index knows of a file. */
export interface KnownFile {
  id: number;
  size: number;
  mtime: number;
}

/** The query's three-letter pieces, each quoted for MATCH. */
export function piecesOf(query: string): string[] {
  const chars = [...query.toLowerCase()];
  const pieces = new Set<string>();
  for (let i = 0; i + 3 <= chars.length; i++)
    pieces.add(chars.slice(i, i + 3).join(''));
  return [...pieces].map((piece) => `"${piece.replaceAll('"', '""')}"`);
}

/** One linked folder's index file, opened in the worker only. */
export class IndexFile {
  readonly #db: Database.Database;

  /** Opens or makes the file at `path` (or `:memory:`); throws if it is unreadable. */
  constructor(path: string) {
    this.#db = new Database(path);
    try {
      this.#db.pragma('journal_mode = WAL');
      this.#db.pragma('synchronous = NORMAL');
      const version = this.#db.pragma('user_version', { simple: true });
      if (version !== SCHEMA_VERSION) {
        this.#db.exec(
          'DROP TABLE IF EXISTS files; DROP TABLE IF EXISTS text; DROP TABLE IF EXISTS meta;',
        );
        this.#db.pragma(`user_version = ${SCHEMA_VERSION}`);
      }
      this.#db.exec(SCHEMA);
    } catch (error) {
      this.#db.close();
      throw error;
    }
  }

  /** Every file the index knows, by its path inside the folder. */
  known(): Map<string, KnownFile> {
    const rows = this.#db
      .prepare<[], KnownFile & { path: string }>(
        'SELECT id, path, size, mtime FROM files',
      )
      .all();
    return new Map(rows.map(({ path, ...known }) => [path, known]));
  }

  /** Keeps a file's text (or why it has none) in place of what was there. */
  put(path: string, file: FileText): void {
    const leftOut: LeftOutReason | null =
      'leftOut' in file ? file.leftOut : null;
    this.#db.transaction(() => {
      const row = this.#db
        .prepare<
          [string, number, number, LeftOutReason | null],
          { id: number }
        >(
          `INSERT INTO files (path, size, mtime, left_out) VALUES (?, ?, ?, ?)
           ON CONFLICT (path) DO UPDATE SET
             size = excluded.size, mtime = excluded.mtime, left_out = excluded.left_out
           RETURNING id`,
        )
        .get(path, file.size, file.mtime, leftOut);
      if (!row) return;
      this.#db.prepare('DELETE FROM text WHERE rowid = ?').run(row.id);
      if ('text' in file)
        this.#db
          .prepare('INSERT INTO text (rowid, body) VALUES (?, ?)')
          .run(row.id, file.text);
    })();
  }

  /** Forgets files, by path. */
  remove(paths: Iterable<string>): void {
    const id = this.#db.prepare<[string], { id: number }>(
      'SELECT id FROM files WHERE path = ?',
    );
    const text = this.#db.prepare('DELETE FROM text WHERE rowid = ?');
    const file = this.#db.prepare('DELETE FROM files WHERE id = ?');
    this.#db.transaction(() => {
      for (const path of paths) {
        const row = id.get(path);
        if (!row) continue;
        text.run(row.id);
        file.run(row.id);
      }
    })();
  }

  /**
   * Files that may hold `query` (three letters or more): every one of its
   * three-letter pieces is in them. Shortest paths first, at most `limit`.
   */
  candidates(query: string, limit: number): string[] {
    const pieces = piecesOf(query);
    if (pieces.length === 0) return [];
    return this.#db
      .prepare<[string, number], { path: string }>(
        `SELECT files.path FROM text JOIN files ON files.id = text.rowid
         WHERE text MATCH ? ORDER BY length(files.path), files.path LIMIT ?`,
      )
      .all(pieces.join(' AND '), limit)
      .map((row) => row.path);
  }

  /** Files with text in the index, and the others by why they are left out. */
  counts(): { files: number; leftOut: LeftOutFiles } {
    const rows = this.#db
      .prepare<[], { leftOut: LeftOutReason | null; count: number }>(
        'SELECT left_out AS leftOut, count(*) AS count FROM files GROUP BY left_out',
      )
      .all();
    const leftOut: LeftOutFiles = { tooLarge: 0, binary: 0, notText: 0 };
    let files = 0;
    for (const row of rows) {
      if (row.leftOut === null) files = row.count;
      else leftOut[row.leftOut] = row.count;
    }
    return { files, leftOut };
  }

  /** Whether a whole read of the folder ever finished. */
  get complete(): boolean {
    return (
      this.#db
        .prepare<[], { value: string }>(
          "SELECT value FROM meta WHERE key = 'complete'",
        )
        .get() !== undefined
    );
  }

  markComplete(): void {
    this.#db
      .prepare(
        "INSERT INTO meta (key, value) VALUES ('complete', '1') ON CONFLICT (key) DO NOTHING",
      )
      .run();
  }

  close(): void {
    this.#db.close();
  }
}
