import { folderIdOf, type MailFolder } from '@ariadne/contracts';
import { and, eq, inArray, isNotNull, ne, sql } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { mailFolders, mailMessages as messages } from '../db/mail-schema.ts';
import type { MailSession } from './imap.ts';
import { folderOf } from './rows.ts';
import type { MailStore } from './store.ts';

/** Keep even widely spaced 32-bit UIDs within a short IMAP command. */
const BATCH = 300;

interface Pending {
  id: number;
  uid: number;
  serverSeen: boolean | null;
}

/**
 * The message row holds the last request, including while offline. Losing
 * the row (disconnect, removal or a new UIDVALIDITY) retires the request.
 * Old local reads and waking a snooze alone never write to the server.
 */
export class ReadFlags {
  readonly #db: WorkspaceDb;
  readonly #store: MailStore;

  constructor(db: WorkspaceDb, store: MailStore) {
    this.#db = db;
    this.#store = store;
  }

  /**
   * Records the request on the messages it changes and says whether any
   * changed. A message already read here and on the server is left alone,
   * so reopening one never writes over a newer change made elsewhere.
   */
  mark(ids: readonly number[], seen: boolean): boolean {
    if (!ids.length) return false;
    const rows = this.#db
      .select({
        id: messages.id,
        seen: messages.seen,
        serverSeen: messages.serverSeen,
      })
      .from(messages)
      .where(and(inArray(messages.id, ids), ne(messages.folder, 'sent')))
      .all();
    // A row from before read flags synced was last counted as it stood here.
    const changed = rows.filter(
      (row) =>
        row.seen !== seen ||
        (row.serverSeen !== null && row.serverSeen !== seen),
    );
    if (!changed.length) return false;
    this.#db.transaction((tx) => {
      for (const row of changed)
        tx.update(messages)
          .set({
            seen,
            pendingSeen: seen,
            serverSeen: row.serverSeen ?? row.seen,
          })
          .where(eq(messages.id, row.id))
          .run();
    });
    return true;
  }

  /** Flush one snapshot. A newer request made during STORE gets its own turn. */
  async send(session: MailSession, current: () => boolean): Promise<boolean> {
    const rows = this.#db
      .select({
        id: messages.id,
        uid: messages.uid,
        folder: messages.folder,
        pendingSeen: messages.pendingSeen,
        serverSeen: messages.serverSeen,
      })
      .from(messages)
      .where(isNotNull(messages.pendingSeen))
      .orderBy(messages.folder, messages.pendingSeen, messages.uid)
      .all();
    let ok = true;
    for (let start = 0; start < rows.length;) {
      const first = rows[start];
      if (!first || !current()) break;
      const folder = folderOf(first.folder);
      const seen = first.pendingSeen;
      const at = this.#store.where({ folder, uid: first.uid });
      let end = start + 1;
      while (
        end - start < BATCH &&
        rows[end]?.folder === first.folder &&
        rows[end]?.pendingSeen === seen
      )
        end++;
      const batch = rows.slice(start, end);
      start = end;
      if (!at?.uidValidity || seen === null) {
        ok = false;
        continue;
      }
      try {
        await session.setSeen(
          at.box,
          at.uidValidity,
          batch.map((row) => row.uid),
          seen,
        );
      } catch {
        // A read-only folder must not prevent writes to the others.
        ok = false;
        if (!session.usable) break;
        continue;
      }
      if (current()) this.#sent(folder, batch, seen);
    }
    return ok;
  }

  /** Move the folder's count and the last known flag together. */
  #sent(folder: MailFolder, batch: Pending[], seen: boolean): void {
    this.#db.transaction((tx) => {
      tx.update(messages)
        .set({
          serverSeen: seen,
          pendingSeen: sql`nullif(${messages.pendingSeen}, ${Number(seen)})`,
        })
        .where(
          inArray(
            messages.id,
            batch.map((row) => row.id),
          ),
        )
        .run();
      const id = folderIdOf(folder);
      if (id === undefined) return;
      const count = batch.filter((row) => row.serverSeen === !seen).length;
      tx.update(mailFolders)
        .set({
          unseen: sql`max(0, ${mailFolders.unseen} + ${seen ? -count : count})`,
        })
        .where(eq(mailFolders.id, id))
        .run();
    });
  }
}
