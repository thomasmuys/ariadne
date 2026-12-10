import Database from 'better-sqlite3';

/**
 * Ariadne once kept AI provider API keys in `provider_keys`. It now uses
 * subscriptions only, and migration 0038 drops that table. These helpers make
 * sure no key survives in the file's free pages afterwards.
 */

/** Whether the workspace still has the old key table, before migrating. */
export function hasKeyTable(sqlite: Database.Database): boolean {
  return (
    sqlite
      .prepare<[], number>(
        "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = 'provider_keys'",
      )
      .pluck()
      .get() !== 0
  );
}

/** Largest blob written at once: SQLite refuses blobs near 1 GB. */
const WIPE_CHUNK_BYTES = 64 * 1024 * 1024;

/**
 * Overwrites every free page with zeros, then writes the WAL back into the
 * file: blobs of zeros take the free pages, a chunk at a time, and dropping
 * them frees the pages again under `secure_delete`. Cheaper than a VACUUM,
 * which rewrites the whole file.
 */
export function wipeFreePages(
  sqlite: Database.Database,
  chunkBytes = WIPE_CHUNK_BYTES,
): void {
  const before = sqlite.pragma('secure_delete', { simple: true });
  sqlite.pragma('secure_delete = ON');
  try {
    const pageSize = Number(sqlite.pragma('page_size', { simple: true }));
    const freePages = () =>
      Number(sqlite.pragma('freelist_count', { simple: true }));
    if (freePages() > 0) {
      sqlite.transaction(() => {
        sqlite.exec('CREATE TABLE ariadne_wipe (zeros BLOB)');
        const insert = sqlite.prepare(
          'INSERT INTO ariadne_wipe VALUES (zeroblob(?))',
        );
        // Each row takes free pages first; the file only grows by the last
        // chunk's leftover, which the drop frees again.
        for (let free = freePages(); free > 0; free = freePages())
          insert.run(Math.min(free * pageSize, chunkBytes));
        sqlite.exec('DROP TABLE ariadne_wipe');
      })();
    }
    sqlite.pragma('wal_checkpoint(TRUNCATE)');
  } finally {
    sqlite.pragma(`secure_delete = ${Number(before)}`);
  }
}

/**
 * Deletes the old key table from a workspace file Ariadne keeps aside (the
 * copies a restore leaves in `before-restore`), and wipes its free pages.
 * Never throws: a copy it cannot open is left as it is.
 */
export function forgetKeysIn(file: string): boolean {
  let sqlite: Database.Database | undefined;
  try {
    sqlite = new Database(file, { fileMustExist: true });
    if (!hasKeyTable(sqlite)) return false;
    sqlite.exec('DROP TABLE provider_keys');
    wipeFreePages(sqlite);
    return true;
  } catch (error) {
    console.warn('[host] could not remove old API keys from', file, error);
    return false;
  } finally {
    sqlite?.close();
  }
}
