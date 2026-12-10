import type { MailAccount, MailSummary } from '@ariadne/contracts';
import { desc, eq, inArray } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { mailAccounts, mailMessages } from '../db/mail-schema.ts';

const ACCOUNT_ID = 1;

/** The stored account, with what syncing remembers about its inbox. */
export interface StoredAccount extends MailAccount {
  uidValidity: string | null;
  syncedAt: string | null;
}

/** A message's list row before it is stored. */
export type NewMessage = Omit<MailSummary, 'id'> & { uid: number };

/** The connected account and its inbox list, in the workspace database. */
export class MailStore {
  readonly #db: WorkspaceDb;

  constructor(db: WorkspaceDb) {
    this.#db = db;
  }

  account(): StoredAccount | undefined {
    const row = this.#db
      .select()
      .from(mailAccounts)
      .where(eq(mailAccounts.id, ACCOUNT_ID))
      .get();
    if (!row) return undefined;
    const { host, port, user, uidValidity, syncedAt } = row;
    return { host, port, user, uidValidity, syncedAt };
  }

  /** Keeps `account` in place of any other, and drops the old messages. */
  replaceAccount(account: MailAccount): void {
    this.#db.transaction((tx) => {
      tx.delete(mailMessages).run();
      tx.delete(mailAccounts).run();
      tx.insert(mailAccounts)
        .values({
          id: ACCOUNT_ID,
          ...account,
          uidValidity: null,
          syncedAt: null,
        })
        .run();
    });
  }

  /** Forgets the account and its messages. */
  clear(): void {
    this.#db.transaction((tx) => {
      tx.delete(mailMessages).run();
      tx.delete(mailAccounts).run();
    });
  }

  /** The inbox, newest first. */
  list(): MailSummary[] {
    return this.#db
      .select()
      .from(mailMessages)
      .orderBy(desc(mailMessages.date), desc(mailMessages.uid))
      .all()
      .map(toSummary);
  }

  find(id: number): (MailSummary & { uid: number }) | undefined {
    const row = this.#db
      .select()
      .from(mailMessages)
      .where(eq(mailMessages.id, id))
      .get();
    return row && { ...toSummary(row), uid: row.uid };
  }

  uids(): number[] {
    return this.#db
      .select({ uid: mailMessages.uid })
      .from(mailMessages)
      .all()
      .map((row) => row.uid);
  }

  /**
   * Writes what a sync found in one transaction: a new UIDVALIDITY voids
   * every stored UID, messages no longer kept go, new ones come in.
   */
  applySync({
    uidValidity,
    remove,
    add,
    syncedAt,
  }: {
    uidValidity: string;
    remove: number[];
    add: NewMessage[];
    syncedAt: string;
  }): void {
    this.#db.transaction((tx) => {
      const account = tx
        .select({ uidValidity: mailAccounts.uidValidity })
        .from(mailAccounts)
        .get();
      if (!account) return;
      if (account.uidValidity !== uidValidity) tx.delete(mailMessages).run();
      for (let at = 0; at < remove.length; at += 500) {
        tx.delete(mailMessages)
          .where(inArray(mailMessages.uid, remove.slice(at, at + 500)))
          .run();
      }
      for (const message of add) {
        tx.insert(mailMessages)
          .values({
            uid: message.uid,
            fromName: message.from.name,
            fromAddress: message.from.address,
            subject: message.subject,
            date: message.date,
            seen: message.seen,
          })
          .onConflictDoNothing()
          .run();
      }
      tx.update(mailAccounts).set({ uidValidity, syncedAt }).run();
    });
  }

  markSeen(id: number): void {
    this.#db
      .update(mailMessages)
      .set({ seen: true })
      .where(eq(mailMessages.id, id))
      .run();
  }
}

function toSummary(row: typeof mailMessages.$inferSelect): MailSummary {
  return {
    id: row.id,
    from: { name: row.fromName, address: row.fromAddress },
    subject: row.subject,
    date: row.date,
    seen: row.seen,
  };
}
