import Database from 'better-sqlite3';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { forgetKeysIn } from '../db/forget-keys.ts';
import { RpcError } from '../rpc.ts';
import { keepSecrets } from './secrets.ts';

/**
 * A restore happens in two steps, because the running host holds the
 * workspace open: `backups.restore` checks the backup and puts a copy next to
 * the workspace file, and the next host start swaps it in before it opens the
 * database (`applyStagedRestore`).
 */

/** The checked copy of a backup that the next start swaps in. */
export function stagedRestorePath(databasePath: string): string {
  return `${databasePath}.restore`;
}

/** Where a restore keeps the workspace it replaces. */
export function setAsideFolder(databasePath: string): string {
  return join(dirname(databasePath), 'before-restore');
}

/**
 * Swaps a staged backup in for the workspace file, keeping the current file
 * (with its WAL, if a crash left one) in `before-restore`, and the calendar
 * links it has (`keepSecrets`). Call after binding the port and before
 * opening the database. Returns where the old data went, or undefined when
 * no restore was staged.
 */
export function applyStagedRestore(
  databasePath: string,
  now: Date = new Date(),
): string | undefined {
  const staged = stagedRestorePath(databasePath);
  // A copy a crash left half-made is never used.
  rmSync(`${staged}.partial`, { force: true });
  if (!existsSync(staged)) return undefined;
  keepSecrets(staged, databasePath);
  const folder = setAsideFolder(databasePath);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const kept = join(folder, `workspace-${fileStamp(now)}.sqlite`);
  if (existsSync(databasePath)) renameSync(databasePath, kept);
  // SQLite finds a WAL by the database's name: move it along under the new one.
  for (const suffix of ['-wal', '-shm']) {
    if (existsSync(databasePath + suffix)) {
      renameSync(databasePath + suffix, kept + suffix);
    }
  }
  renameSync(staged, databasePath);
  return kept;
}

/**
 * Deletes the API keys an older Ariadne kept from the workspaces a restore
 * set aside, as migration 0038 does for the live one (subscriptions only,
 * DECISIONS.md 2026-12-10). Returns how many copies held keys.
 */
export function forgetSetAsideKeys(databasePath: string): number {
  const folder = setAsideFolder(databasePath);
  if (!existsSync(folder)) return 0;
  return readdirSync(folder)
    .filter((name) => name.endsWith('.sqlite'))
    .filter((name) => forgetKeysIn(join(folder, name))).length;
}

/**
 * Throws an error the user can act on unless `path` is a whole Ariadne
 * workspace that this build can open: not damaged, and not made by a newer
 * build with migrations this one lacks.
 */
export function checkBackup(path: string, knownMigrations: number): void {
  let sqlite: Database.Database | undefined;
  try {
    sqlite = new Database(path, { fileMustExist: true });
    const check = sqlite.pragma('quick_check', { simple: true });
    if (check !== 'ok') throw new Error(String(check));
    const tables = new Set(
      sqlite
        .prepare(
          "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('workspace_meta', '__drizzle_migrations')",
        )
        .pluck()
        .all(),
    );
    if (tables.size !== 2) throw new Error('Not an Ariadne workspace');
    const applied = sqlite
      .prepare('SELECT count(*) FROM __drizzle_migrations')
      .pluck()
      .get();
    if (typeof applied === 'number' && applied > knownMigrations) {
      throw new RpcError(
        'bad_request',
        'This backup is from a newer version of Ariadne. Update Ariadne, then restore it.',
      );
    }
  } catch (error) {
    if (error instanceof RpcError) throw error;
    console.warn('[backups] backup check failed', error);
    throw new RpcError(
      'bad_request',
      'This backup is damaged or is not an Ariadne workspace.',
    );
  } finally {
    sqlite?.close();
  }
}

/** `2026-12-10T07-12-05`: a time that sorts and is safe in a file name. */
function fileStamp(date: Date): string {
  return date.toISOString().slice(0, 19).replaceAll(':', '-');
}
