import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';

/**
 * Tables that hold secrets: they stay with the workspace on this computer and
 * never go into a backup, which may sit on a NAS or in a synced cloud folder.
 * A restore keeps the ones the workspace has, so it never signs the user out.
 *
 * Only AI provider keys qualify. The mail account's password or Microsoft
 * sign-in lives in the OS keychain, `workspace_meta` holds settings and
 * counters, and the local model server's address may not carry a user name or
 * password. Calendar links can be secret addresses too (#581).
 */
const SECRET_TABLES = ['provider_keys'] as const;

/**
 * Empties the secret tables of a snapshot that is about to be copied into the
 * backup folder. With `secure_delete` on, each table is dropped and made again
 * rather than emptied, so its pages are zeroed, and every page that was
 * already free is zeroed too, since the live workspace may have freed pages
 * that held an older key.
 */
export function removeSecrets(snapshotPath: string): void {
  const sqlite = new Database(snapshotPath, { fileMustExist: true });
  try {
    // The snapshot keeps the workspace's WAL mode; a rollback journal leaves
    // no copy of the old pages behind once the change commits.
    sqlite.pragma('journal_mode = DELETE');
    sqlite.pragma('secure_delete = ON');
    const schema = sqlite.prepare<[string], string>(
      "SELECT sql FROM sqlite_master WHERE tbl_name = ? AND sql IS NOT NULL ORDER BY type = 'table' DESC",
    );
    sqlite.transaction(() => {
      for (const table of SECRET_TABLES) {
        const statements = schema.pluck().all(table);
        if (statements.length === 0) continue;
        sqlite.exec(`DROP TABLE "${table}"`);
        for (const statement of statements) sqlite.exec(statement);
      }
    })();
    wipeFreePages(sqlite);
  } finally {
    sqlite.close();
  }
}

/**
 * Overwrites every free page with zeros: a blob of zeros as large as the free
 * pages takes them all, and dropping it frees them again under
 * `secure_delete`. Cheaper than a VACUUM, which rewrites the whole file.
 */
function wipeFreePages(sqlite: Database.Database): void {
  const free = Number(sqlite.pragma('freelist_count', { simple: true }));
  if (free === 0) return;
  const pageSize = Number(sqlite.pragma('page_size', { simple: true }));
  sqlite.transaction(() => {
    sqlite.exec('CREATE TABLE ariadne_wipe (zeros BLOB)');
    sqlite
      .prepare('INSERT INTO ariadne_wipe VALUES (zeroblob(?))')
      .run(free * pageSize);
    sqlite.exec('DROP TABLE ariadne_wipe');
  })();
}

/**
 * Gives a staged restore the secrets of the workspace it is about to replace,
 * so the restored workspace has the keys the user has now and never the ones
 * from the day of the backup. Runs before the swap, so a crash right after it
 * cannot lose them. Without a workspace to replace, the backup's own keys
 * stay. Never throws: should copying fail, the restored workspace has no keys
 * and the user enters them again.
 */
export function keepSecrets(stagedPath: string, workspacePath: string): void {
  if (!existsSync(workspacePath)) return;
  let staged: Database.Database | undefined;
  try {
    staged = new Database(stagedPath, { fileMustExist: true });
    replaceSecrets(staged, workspacePath);
  } catch (error) {
    console.warn('[backups] could not keep the AI keys', error);
    if (staged) clearSecrets(staged);
  } finally {
    staged?.close();
  }
}

/** Replaces the secret tables of `staged` with those of the workspace. */
function replaceSecrets(
  staged: Database.Database,
  workspacePath: string,
): void {
  staged.prepare('ATTACH DATABASE ? AS workspace').run(workspacePath);
  try {
    staged.transaction(() => {
      for (const table of SECRET_TABLES) {
        // A backup older than a secret table gets it from its migrations.
        const columns = sharedColumns(staged, table);
        if (columns === undefined) continue;
        staged.exec(`DELETE FROM main."${table}"`);
        if (columns === '') continue;
        staged.exec(
          `INSERT INTO main."${table}" (${columns}) SELECT ${columns} FROM workspace."${table}"`,
        );
      }
    })();
  } finally {
    staged.exec('DETACH DATABASE workspace');
  }
}

/**
 * The quoted columns `table` has in both files: undefined when the backup
 * lacks the table, empty when only the backup has it.
 */
function sharedColumns(
  sqlite: Database.Database,
  table: string,
): string | undefined {
  const columns = sqlite.prepare<[string, string], string>(
    'SELECT name FROM pragma_table_info(?, ?)',
  );
  const inBackup = columns.pluck().all(table, 'main');
  if (inBackup.length === 0) return undefined;
  const inWorkspace = new Set(columns.pluck().all(table, 'workspace'));
  return inBackup
    .filter((name) => inWorkspace.has(name))
    .map((name) => `"${name}"`)
    .join(', ');
}

/** Fails closed: a backup's keys may be ones the user removed since. */
function clearSecrets(staged: Database.Database): void {
  try {
    const exists = staged.prepare<[string], number>(
      "SELECT count(*) FROM main.sqlite_master WHERE type = 'table' AND name = ?",
    );
    for (const table of SECRET_TABLES) {
      if (exists.pluck().get(table)) {
        staged.exec(`DELETE FROM main."${table}"`);
      }
    }
  } catch (error) {
    console.warn('[backups] could not clear the backup’s AI keys', error);
  }
}
