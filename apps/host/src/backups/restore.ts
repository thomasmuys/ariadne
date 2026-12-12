import { KEPT_SET_ASIDE } from '@ariadne/contracts';
import Database from 'better-sqlite3';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { forgetKeysIn } from '../db/forget-keys.ts';
import { RpcError } from '../rpc.ts';
import { keepSecrets } from './secrets.ts';
import {
  SHARED_FILES_KEY,
  SHARED_RESTORED_KEY,
  SHARED_SUMMARY_KEY,
} from './shared-files.ts';

/**
 * A restore happens in two steps, because the running host holds the
 * workspace open: `backups.restore` checks the backup and puts a copy next to
 * the workspace file, and the next host start swaps it in before it opens the
 * database (`applyStagedRestore`).
 */

/** `workspace-2026-12-10T07-12-05.sqlite`: a copy a restore set aside. */
const SET_ASIDE_COPY =
  /^workspace-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.sqlite$/;

/** `files-2026-12-10T07-12-05`: shared files a restore replaced (#1078). */
const SET_ASIDE_FILES = /^files-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}$/;

/** SQLite's files next to a copy: its WAL and shared memory index. */
const WAL_SUFFIXES = ['-wal', '-shm'] as const;

/** The checked copy of a backup that the next start swaps in. */
export function stagedRestorePath(databasePath: string): string {
  return `${databasePath}.restore`;
}

/** Where a restore keeps the workspace it replaces. */
export function setAsideFolder(databasePath: string): string {
  return join(dirname(databasePath), 'before-restore');
}

/** Where a restore made at `now` keeps the shared files it replaces. */
export function setAsideFilesFolder(databasePath: string, now: Date): string {
  return join(setAsideFolder(databasePath), `files-${fileStamp(now)}`);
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
  keepChoices(staged, databasePath);
  const folder = setAsideFolder(databasePath);
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const kept = join(folder, `workspace-${fileStamp(now)}.sqlite`);
  if (existsSync(databasePath)) renameSync(databasePath, kept);
  // SQLite finds a WAL by the database's name: move it along under the new one.
  for (const suffix of WAL_SUFFIXES) {
    if (existsSync(databasePath + suffix)) {
      renameSync(databasePath + suffix, kept + suffix);
    }
  }
  renameSync(staged, databasePath);
  try {
    writeFileSync(join(folder, LAST_COPY_FILE), basename(kept));
  } catch (error) {
    console.warn('[backups] could not note the last copy', error);
  }
  return kept;
}

/**
 * `workspace_meta` key, `on` while new backups are encrypted. The passphrase
 * itself is never in the workspace: only this flag, so a host that starts
 * without it makes no plain backup by mistake. A choice of this computer,
 * kept across restores (`keepChoices`).
 */
export const ENCRYPT_KEY = 'backups.encrypt';

/**
 * The backup choices of this computer, kept across restores
 * (`keepChoices`): whether backups are encrypted and take shared files,
 * what the newest backup in the folder took and what the restore put back.
 */
const KEPT_CHOICES = [
  ENCRYPT_KEY,
  SHARED_FILES_KEY,
  SHARED_SUMMARY_KEY,
  SHARED_RESTORED_KEY,
];

/**
 * Gives a staged restore the workspace's backup choices (`KEPT_CHOICES`). A
 * backup from before encryption was turned on would otherwise bring back
 * plain backups, and one from before it was turned off a host waiting for a
 * passphrase. Runs before the swap, reads the workspace without changing
 * it, and never throws: the app hands the passphrase over at connect, which
 * turns encryption back on.
 */
function keepChoices(stagedPath: string, workspacePath: string): void {
  if (!existsSync(workspacePath)) return;
  try {
    const workspace = new Database(workspacePath, {
      readonly: true,
      fileMustExist: true,
    });
    let values: unknown[];
    try {
      const read = workspace
        .prepare('SELECT value FROM workspace_meta WHERE key = ?')
        .pluck();
      values = KEPT_CHOICES.map((key) => read.get(key));
    } finally {
      workspace.close();
    }
    const staged = new Database(stagedPath, { fileMustExist: true });
    try {
      const remove = staged.prepare('DELETE FROM workspace_meta WHERE key = ?');
      const insert = staged.prepare(
        'INSERT INTO workspace_meta (key, value) VALUES (?, ?)',
      );
      staged.transaction(() => {
        KEPT_CHOICES.forEach((key, index) => {
          remove.run(key);
          const value = values[index];
          if (typeof value === 'string') insert.run(key, value);
        });
      })();
    } finally {
      staged.close();
    }
  } catch (error) {
    console.warn('[backups] could not keep the backup choices', error);
  }
}

/**
 * The copies in `before-restore` (or with `pattern`, the shared files
 * folders), newest first: their names sort by time.
 */
function setAsideCopies(folder: string, pattern = SET_ASIDE_COPY): string[] {
  if (!existsSync(folder)) return [];
  try {
    return readdirSync(folder)
      .filter((name) => pattern.test(name))
      .sort()
      .reverse();
  } catch (error) {
    // A start must never fail over this folder: no copies is the safe answer.
    console.warn(`[backups] could not read ${folder}`, error);
    return [];
  }
}

/**
 * Names the copy the last restore set aside. Copies sort by a name the clock
 * gave them, so a clock that went back names the newest copy as an old one;
 * this keeps it until a later restore.
 */
const LAST_COPY_FILE = 'last';

function lastCopy(folder: string): string | undefined {
  try {
    const name = readFileSync(join(folder, LAST_COPY_FILE), 'utf8').trim();
    return SET_ASIDE_COPY.test(name) ? name : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Deletes the copies restores set aside beyond the newest `keep`, each with
 * its WAL. `justMade`, the copy the restore at this start set aside (or else
 * the one the last restore noted), is always kept, even when a clock that
 * went back gave it an older name. Call after
 * `applyStagedRestore`, before the database opens: the host holds its port,
 * so no other restore runs meanwhile. Never throws; a copy it cannot delete
 * stays until the next start. Returns the names it deleted.
 */
export function pruneSetAside(
  databasePath: string,
  justMade?: string,
  keep: number = KEPT_SET_ASIDE,
): string[] {
  const folder = setAsideFolder(databasePath);
  const kept = new Set<string>();
  const last = justMade === undefined ? lastCopy(folder) : basename(justMade);
  if (last !== undefined) kept.add(last);
  const copies = setAsideCopies(folder);
  for (const name of copies) {
    if (kept.size >= Math.max(1, keep)) break;
    kept.add(name);
  }
  const removed: string[] = [];
  for (const name of copies) {
    if (kept.has(name)) continue;
    const path = join(folder, name);
    try {
      // The WAL goes first, so a WAL never outlives its copy unseen. Should
      // the copy itself then stay (a file lock on Windows), it lacks its last
      // writes and goes at the next start.
      for (const suffix of WAL_SUFFIXES) rmSync(path + suffix, { force: true });
      rmSync(path);
      removed.push(name);
    } catch (error) {
      console.warn(`[backups] could not delete ${path}`, error);
    }
  }
  // Shared files restores replaced: those of the last `keep` restores.
  for (const name of setAsideCopies(folder, SET_ASIDE_FILES).slice(
    Math.max(1, keep),
  )) {
    const path = join(folder, name);
    try {
      rmSync(path, { recursive: true, force: true });
      removed.push(name);
    } catch (error) {
      console.warn(`[backups] could not delete ${path}`, error);
    }
  }
  return removed;
}

/** How many copies restores set aside, and the space they take with their WALs. */
export async function setAsideUsage(
  databasePath: string,
): Promise<{ count: number; bytes: number }> {
  const folder = setAsideFolder(databasePath);
  const copies = setAsideCopies(folder);
  const sizes = await Promise.all(
    copies.flatMap((name) =>
      ['', ...WAL_SUFFIXES].map((suffix) =>
        stat(join(folder, name + suffix)).then(
          (info) => info.size,
          () => 0,
        ),
      ),
    ),
  );
  let bytes = sizes.reduce((sum, size) => sum + size, 0);
  for (const name of setAsideCopies(folder, SET_ASIDE_FILES))
    bytes += await folderBytes(join(folder, name));
  return { count: copies.length, bytes };
}

/** The most entries `folderBytes` looks at, so a status stays quick. */
const MAX_COUNTED_ENTRIES = 20_000;

/** The size of the files in `folder`, links not followed, up to a bound. */
async function folderBytes(folder: string): Promise<number> {
  let bytes = 0;
  let seen = 0;
  const folders = [folder];
  for (let next = folders.pop(); next !== undefined; next = folders.pop()) {
    const entries = await readdir(next, { withFileTypes: true }).catch(
      () => [],
    );
    for (const entry of entries) {
      if (++seen > MAX_COUNTED_ENTRIES) return bytes;
      const path = join(next, entry.name);
      if (entry.isDirectory()) folders.push(path);
      else if (entry.isFile())
        bytes += await stat(path).then(
          (info) => info.size,
          () => 0,
        );
    }
  }
  return bytes;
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
