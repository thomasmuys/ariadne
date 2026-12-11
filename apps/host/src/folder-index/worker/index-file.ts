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

/**
 * The query's three-letter pieces, each quoted for MATCH. JavaScript's
 * lower case and FTS5's case folding differ for a few letters (`İ`, `ẞ`);
 * such a query may miss files, never show a wrong line.
 */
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
  /** Statements by their SQL, prepared once: a first read runs them per file. */
  readonly #prepared = new Map<string, Database.Statement>();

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

  #sql(sql: string): Database.Statement {
    let statement = this.#prepared.get(sql);
    if (!statement) {
      statement = this.#db.prepare(sql);
      this.#prepared.set(sql, statement);
    }
    return statement;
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

  /** What the index knows of one file, by its path inside the folder. */
  knownFile(path: string): KnownFile | undefined {
    return this.#sql('SELECT id, size, mtime FROM files WHERE path = ?').get(
      path,
    ) as KnownFile | undefined;
  }

  /** Whether the index knows any file inside the folder at `path`. */
  holdsUnder(path: string): boolean {
    // Every path that starts with `path/` sorts between `path/` and `path0`.
    return (
      this.#sql('SELECT 1 FROM files WHERE path > ? AND path < ? LIMIT 1').get(
        `${path}/`,
        `${path}0`,
      ) !== undefined
    );
  }

  /**
   * Holds the writes that follow in one transaction until `commit`. Writes
   * inside it still run as their own savepoints.
   */
  begin(): void {
    if (!this.#db.inTransaction) this.#db.exec('BEGIN');
  }

  /**
   * Writes what `begin` held; nothing when no transaction is open. A commit
   * that fails (another process holds the file) gives up those writes
   * rather than leave the transaction open for the next `begin` to join.
   */
  commit(): void {
    if (!this.#db.inTransaction) return;
    try {
      this.#db.exec('COMMIT');
    } catch (error) {
      this.rollback();
      throw error;
    }
  }

  /** Gives up what `begin` held, if anything. */
  rollback(): void {
    if (this.#db.inTransaction) this.#db.exec('ROLLBACK');
  }

  /** Keeps a file's text (or why it has none) in place of what was there. */
  put(path: string, file: FileText): void {
    const leftOut: LeftOutReason | null =
      'leftOut' in file ? file.leftOut : null;
    this.#db.transaction(() => {
      const row = this.#sql(
        `INSERT INTO files (path, size, mtime, left_out) VALUES (?, ?, ?, ?)
           ON CONFLICT (path) DO UPDATE SET
             size = excluded.size, mtime = excluded.mtime, left_out = excluded.left_out
           RETURNING id`,
      ).get(path, file.size, file.mtime, leftOut) as { id: number } | undefined;
      if (!row) return;
      this.#sql('DELETE FROM text WHERE rowid = ?').run(row.id);
      if ('text' in file)
        this.#sql('INSERT INTO text (rowid, body) VALUES (?, ?)').run(
          row.id,
          file.text,
        );
    })();
  }

  /** Forgets files, by path. */
  remove(paths: Iterable<string>): void {
    const id = this.#sql('SELECT id FROM files WHERE path = ?');
    const text = this.#sql('DELETE FROM text WHERE rowid = ?');
    const file = this.#sql('DELETE FROM files WHERE id = ?');
    this.#db.transaction(() => {
      for (const path of paths) {
        const row = id.get(path) as { id: number } | undefined;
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
