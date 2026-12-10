import type Database from 'better-sqlite3';

/*
 * Which stored files something in the workspace still refers to. Pages, page
 * versions and task descriptions are Yjs states, conversations and undo
 * records are JSON (undo records hold Yjs updates in base64), artifacts are
 * HTML. Rather than know each of those formats, and miss the next feature's,
 * this reads every value in every table and looks for the file's id: ids are
 * random UUIDs, so one that appears anywhere is a reference. Yjs writes each
 * string's bytes in one piece, so an id in a page shows up whole. A false
 * match only keeps a file; a missed one would lose it, so the search errs
 * towards finding.
 */

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
/**
 * A run long enough to be base64 of a whole UUID (48 characters), in either
 * alphabet. Only runs are matched, so the regex stays linear.
 */
const BASE64_RUN = /[A-Za-z0-9+/_-]{48,}/g;

/** Tables that never refer to files: the files themselves, and SQLite's own. */
const SKIPPED = new Set(['files', '__drizzle_migrations']);

/** The ids in `wanted` that some value in the workspace contains. */
export function referencedFiles(
  sqlite: Database.Database,
  wanted: ReadonlySet<string>,
): Set<string> {
  const found = new Set<string>();
  if (wanted.size === 0) return found;
  const look = (text: string) => {
    for (const [match] of text.matchAll(UUID)) {
      const id = match.toLowerCase();
      if (wanted.has(id)) found.add(id);
    }
  };
  for (const table of scannedTables(sqlite)) {
    const rows = sqlite
      .prepare(`SELECT * FROM "${table.replaceAll('"', '""')}"`)
      .raw()
      .iterate() as IterableIterator<unknown[]>;
    for (const row of rows) {
      for (const value of row) {
        const text = asText(value);
        if (text === undefined) continue;
        look(text);
        for (const decoded of base64Payloads(text)) look(decoded);
      }
    }
  }
  return found;
}

/**
 * Every ordinary table but `SKIPPED`. Virtual tables (search) are left out:
 * their shadow tables are ordinary ones and are read anyway.
 */
function scannedTables(sqlite: Database.Database): string[] {
  const rows = sqlite
    .prepare<[], { name: string; sql: string | null }>(
      "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'",
    )
    .all();
  return rows
    .filter((row) => !SKIPPED.has(row.name))
    .filter((row) => !/^\s*CREATE\s+VIRTUAL\b/i.test(row.sql ?? ''))
    .map((row) => row.name);
}

/** A text or blob value as text, byte for byte; undefined for numbers. */
function asText(value: unknown): string | undefined {
  if (typeof value === 'string') return value;
  if (Buffer.isBuffer(value)) return value.toString('latin1');
  return undefined;
}

/**
 * What each long base64 run in `text` decodes to, read from each of the four
 * places it could start, since the run may begin a character or more before
 * the real data.
 */
function* base64Payloads(text: string): Generator<string> {
  for (const [run] of text.matchAll(BASE64_RUN)) {
    for (let start = 0; start < 4; start++) {
      yield Buffer.from(run.slice(start), 'base64').toString('latin1');
    }
  }
}
