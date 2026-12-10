import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import { NO_CALENDAR_LINK } from '../db/calendars-schema.ts';
import { wipeFreePages } from '../db/wipe-free-pages.ts';

/**
 * Secrets stay with the workspace on this computer and never go into a
 * backup, which may sit on a NAS or in a synced cloud folder. A restore keeps
 * the ones the workspace has, so it never breaks what works now.
 *
 * Only calendar links qualify: a Google "secret address", an Outlook
 * published calendar or an iCloud shared link reads the calendar for anyone
 * who has it. The mail account's password or Microsoft sign-in lives in the
 * OS keychain, `workspace_meta` holds settings and counters, and the local
 * model server's address may not carry a user name or password.
 */

/**
 * Takes the calendar links out of a snapshot that is about to be copied into
 * the backup folder. The live workspace may have left older links in the
 * unused space of the table's pages, so the table is made again rather than
 * updated: under `secure_delete` its old pages are zeroed as they are freed,
 * and every page that was already free is zeroed too.
 */
export function removeSecrets(snapshotPath: string): void {
  const sqlite = new Database(snapshotPath, { fileMustExist: true });
  try {
    // The snapshot keeps the workspace's WAL mode; a rollback journal leaves
    // no copy of the old pages behind once the change commits.
    sqlite.pragma('journal_mode = DELETE');
    sqlite.pragma('secure_delete = ON');
    // Dropping the table must not take its events along.
    sqlite.pragma('foreign_keys = OFF');
    // The rows wait in memory, never in a temporary file.
    sqlite.pragma('temp_store = MEMORY');
    if (hasLinks(sqlite, 'main')) {
      const schema = sqlite
        .prepare<[], string>(
          "SELECT sql FROM sqlite_master WHERE tbl_name = 'calendars' AND sql IS NOT NULL ORDER BY type = 'table' DESC",
        )
        .pluck()
        .all();
      sqlite.transaction(() => {
        sqlite.exec(
          'CREATE TEMP TABLE ariadne_calendars AS SELECT * FROM calendars',
        );
        sqlite
          .prepare('UPDATE temp.ariadne_calendars SET url = ?')
          .run(NO_CALENDAR_LINK);
        sqlite.exec('DROP TABLE main.calendars');
        for (const statement of schema) sqlite.exec(statement);
        sqlite.exec(
          'INSERT INTO main.calendars SELECT * FROM temp.ariadne_calendars',
        );
        sqlite.exec('DROP TABLE temp.ariadne_calendars');
      })();
    }
    wipeFreePages(sqlite);
  } finally {
    sqlite.close();
  }
}

/**
 * Gives a staged restore the calendar links of the workspace it is about to
 * replace, so every calendar the workspace has now keeps working. A calendar
 * only the backup has keeps the backup's own link, which is none unless an
 * older Ariadne made it, and the user pastes it again. Runs before the swap, so a crash
 * right after it cannot lose them. Never throws: should copying fail, the
 * restored calendars wait for their links.
 */
export function keepSecrets(stagedPath: string, workspacePath: string): void {
  if (!existsSync(workspacePath)) return;
  let staged: Database.Database | undefined;
  try {
    staged = new Database(stagedPath, { fileMustExist: true });
    staged.prepare('ATTACH DATABASE ? AS workspace').run(workspacePath);
    try {
      if (hasLinks(staged, 'main') && hasLinks(staged, 'workspace')) {
        staged.exec(
          `UPDATE main.calendars SET url = (
             SELECT w.url FROM workspace.calendars w WHERE w.id = main.calendars.id
           ) WHERE id IN (SELECT id FROM workspace.calendars)`,
        );
      }
    } finally {
      staged.exec('DETACH DATABASE workspace');
    }
  } catch (error) {
    console.warn('[backups] could not keep the calendar links', error);
  } finally {
    staged?.close();
  }
}

/** Whether `schema` has calendars with links (a backup may predate them). */
function hasLinks(sqlite: Database.Database, schema: string): boolean {
  return sqlite
    .prepare<[string, string], string>(
      'SELECT name FROM pragma_table_info(?, ?)',
    )
    .pluck()
    .all('calendars', schema)
    .includes('url');
}
