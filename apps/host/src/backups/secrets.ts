import Database from 'better-sqlite3';
import { existsSync } from 'node:fs';
import { NO_CALENDAR_LINK } from '../db/calendars-schema.ts';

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
 * Writes a copy of `snapshotPath` without calendar links to `cleanPath`, for
 * the backup folder. The snapshot holds the live file's pages as they are,
 * and those keep older links in unused space, in free pages and in pages
 * other tables took over since. `VACUUM INTO` writes only what the tables
 * hold now, so none of that reaches the copy. Runs on the host's thread:
 * about a second for each few hundred MB, once a day.
 */
export function removeSecrets(snapshotPath: string, cleanPath: string): void {
  const sqlite = new Database(snapshotPath, { fileMustExist: true });
  try {
    if (hasLinks(sqlite)) {
      sqlite.prepare('UPDATE calendars SET url = ?').run(NO_CALENDAR_LINK);
    }
    sqlite.prepare('VACUUM INTO ?').run(cleanPath);
  } finally {
    sqlite.close();
  }
}

/**
 * Gives a staged restore the calendar links of the workspace it is about to
 * replace, so every calendar the workspace has now keeps working. A calendar
 * only the backup has keeps the backup's own link, which is none unless an
 * older Ariadne made it, and the user pastes it again. Runs before the swap,
 * so a crash right after it cannot lose them, and reads the workspace
 * without changing it. Never throws: should copying fail, the restored
 * calendars wait for their links.
 */
export function keepSecrets(stagedPath: string, workspacePath: string): void {
  if (!existsSync(workspacePath)) return;
  try {
    const links = linksIn(workspacePath);
    if (links.length === 0) return;
    const staged = new Database(stagedPath, { fileMustExist: true });
    try {
      if (!hasLinks(staged)) return;
      const update = staged.prepare(
        'UPDATE calendars SET url = :url WHERE id = :id',
      );
      staged.transaction(() => {
        for (const link of links) update.run(link);
      })();
    } finally {
      staged.close();
    }
  } catch (error) {
    console.warn('[backups] could not keep the calendar links', error);
  }
}

/** Each calendar's link in a workspace, read without changing the file. */
function linksIn(path: string): { id: string; url: string }[] {
  const sqlite = new Database(path, { readonly: true, fileMustExist: true });
  try {
    if (!hasLinks(sqlite)) return [];
    return sqlite
      .prepare<[string], { id: string; url: string }>(
        'SELECT id, url FROM calendars WHERE url <> ?',
      )
      .all(NO_CALENDAR_LINK);
  } finally {
    sqlite.close();
  }
}

/** Whether the file has calendars with links (a backup may predate them). */
function hasLinks(sqlite: Database.Database): boolean {
  return sqlite
    .prepare<[string], string>('SELECT name FROM pragma_table_info(?)')
    .pluck()
    .all('calendars')
    .includes('url');
}
