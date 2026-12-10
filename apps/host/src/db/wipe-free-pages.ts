import type Database from 'better-sqlite3';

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
