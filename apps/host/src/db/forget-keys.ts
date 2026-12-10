import Database from 'better-sqlite3';
import { wipeFreePages } from './wipe-free-pages.ts';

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
