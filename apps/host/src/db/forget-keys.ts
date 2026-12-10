import type Database from 'better-sqlite3';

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

/**
 * Overwrites every free page with zeros, then writes the WAL back into the
 * file: a blob of zeros as large as the free pages takes them all, and
 * dropping it frees them again under `secure_delete`. Cheaper than a VACUUM,
 * which rewrites the whole file.
 */
export function wipeFreePages(sqlite: Database.Database): void {
  const before = sqlite.pragma('secure_delete', { simple: true });
  sqlite.pragma('secure_delete = ON');
  try {
    const free = Number(sqlite.pragma('freelist_count', { simple: true }));
    if (free > 0) {
      const pageSize = Number(sqlite.pragma('page_size', { simple: true }));
      sqlite.transaction(() => {
        sqlite.exec('CREATE TABLE ariadne_wipe (zeros BLOB)');
        sqlite
          .prepare('INSERT INTO ariadne_wipe VALUES (zeroblob(?))')
          .run(free * pageSize);
        sqlite.exec('DROP TABLE ariadne_wipe');
      })();
    }
    sqlite.pragma('wal_checkpoint(TRUNCATE)');
  } finally {
    sqlite.pragma(`secure_delete = ${Number(before)}`);
  }
}
