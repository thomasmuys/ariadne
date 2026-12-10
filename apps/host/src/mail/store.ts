import {
  MailSignIn,
  MailTriage,
  type MailAccount,
  type MailSummary,
} from '@ariadne/contracts';
import { and, count, desc, eq, inArray, isNull } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { mailAccounts, mailMessages } from '../db/mail-schema.ts';

const ACCOUNT_ID = 1;

/** The stored account, with what syncing remembers about its inbox. */
export interface StoredAccount extends MailAccount {
  uidValidity: string | null;
  syncedAt: string | null;
}

/** A message's list row before it is stored. */
export type NewMessage = Pick<
  MailSummary,
  'from' | 'subject' | 'date' | 'seen' | 'messageId'
> & {
  uid: number;
};

/** A stored message: its list row, server UID, draft and when it was answered. */
export type StoredMessage = MailSummary & {
  uid: number;
  draft: string | null;
  repliedAt: string | null;
};

/** A message's whole stored row, kept so an undone move can put it back. */
export type MessageRow = typeof mailMessages.$inferSelect;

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
    const { host, port, user, uidValidity, syncedAt, smtpHost, smtpPort } = row;
    const smtp =
      smtpHost !== null && smtpPort !== null
        ? { host: smtpHost, port: smtpPort }
        : null;
    const signIn = MailSignIn.safeParse(row.signIn).data ?? 'password';
    return { host, port, user, smtp, signIn, uidValidity, syncedAt };
  }

  /** Keeps `account` in place of any other, and drops the old messages. */
  replaceAccount({ smtp, ...account }: MailAccount): void {
    this.#db.transaction((tx) => {
      tx.delete(mailMessages).run();
      tx.delete(mailAccounts).run();
      tx.insert(mailAccounts)
        .values({
          id: ACCOUNT_ID,
          ...account,
          smtpHost: smtp?.host ?? null,
          smtpPort: smtp?.port ?? null,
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

  /** How many listed messages are unread. */
  unread(): number {
    return (
      this.#db
        .select({ unread: count() })
        .from(mailMessages)
        .where(eq(mailMessages.seen, false))
        .get()?.unread ?? 0
    );
  }

  find(id: number): StoredMessage | undefined {
    const row = this.#db
      .select()
      .from(mailMessages)
      .where(eq(mailMessages.id, id))
      .get();
    return (
      row && {
        ...toSummary(row),
        uid: row.uid,
        draft: row.draft,
        repliedAt: row.repliedAt,
      }
    );
  }

  /** Unread messages triage has not labelled yet, newest first. */
  untriaged(limit: number): number[] {
    return this.#db
      .select({ id: mailMessages.id })
      .from(mailMessages)
      .where(and(eq(mailMessages.seen, false), isNull(mailMessages.triage)))
      .orderBy(desc(mailMessages.date), desc(mailMessages.uid))
      .limit(limit)
      .all()
      .map((row) => row.id);
  }

  setTriage(id: number, triage: MailTriage, summary: string): void {
    this.#db
      .update(mailMessages)
      .set({ triage, summary })
      .where(eq(mailMessages.id, id))
      .run();
  }

  setDraft(id: number, draft: string | null): void {
    this.#db
      .update(mailMessages)
      .set({ draft })
      .where(eq(mailMessages.id, id))
      .run();
  }

  /** The reply went out: the draft goes and the message counts as answered. */
  markReplied(id: number, at: string): void {
    this.#db
      .update(mailMessages)
      .set({ draft: null, repliedAt: at })
      .where(eq(mailMessages.id, id))
      .run();
  }

  uids(): number[] {
    return this.#db
      .select({ uid: mailMessages.uid })
      .from(mailMessages)
      .all()
      .map((row) => row.uid);
  }

  /** Messages kept from before links, whose Message-ID was never read. */
  uidsWithoutMessageId(): number[] {
    return this.#db
      .select({ uid: mailMessages.uid })
      .from(mailMessages)
      .where(isNull(mailMessages.messageId))
      .all()
      .map((row) => row.uid);
  }

  /** The subject of the newest message with this Message-ID, if one is kept. */
  subjectOf(messageId: string): string | undefined {
    return this.#db
      .select({ subject: mailMessages.subject })
      .from(mailMessages)
      .where(eq(mailMessages.messageId, messageId))
      .orderBy(desc(mailMessages.date), desc(mailMessages.uid))
      .limit(1)
      .all()[0]?.subject;
  }

  /**
   * Writes what a sync found in one transaction: a new UIDVALIDITY voids
   * every stored UID, messages no longer kept go, new ones come in. A
   * message already kept only takes its Message-ID from `add`, and its
   * read state from `seen` (see `mergeSeen`).
   */
  applySync({
    uidValidity,
    remove,
    add,
    seen,
    touched,
    syncedAt,
  }: {
    uidValidity: string;
    remove: number[];
    add: NewMessage[];
    /** Kept messages' \\Seen flag on the server, by UID. */
    seen: ReadonlyMap<number, boolean>;
    /** UIDs opened in Ariadne during the check: their read state stays. */
    touched: ReadonlySet<number>;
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
            serverSeen: message.seen,
            messageId: message.messageId ?? '',
          })
          .onConflictDoUpdate({
            target: mailMessages.uid,
            set: { messageId: message.messageId ?? '' },
          })
          .run();
      }
      if (account.uidValidity === uidValidity && seen.size > 0)
        updateSeen(tx, seen, touched);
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

  /** Unread here and, as the caller just made it, on the server. */
  markUnseen(id: number): void {
    this.#db
      .update(mailMessages)
      .set({ seen: false, serverSeen: false })
      .where(eq(mailMessages.id, id))
      .run();
  }

  /** Takes a message out of the list; its row, or undefined if it was gone. */
  take(id: number): MessageRow | undefined {
    return this.#db.transaction((tx) => {
      const row = tx
        .select()
        .from(mailMessages)
        .where(eq(mailMessages.id, id))
        .get();
      if (row) tx.delete(mailMessages).where(eq(mailMessages.id, id)).run();
      return row;
    });
  }

  /**
   * Puts a taken row back under the UID the inbox now gives it, with its
   * triage, draft and reply as they were. A sync that already listed that
   * UID wins.
   */
  putBack(row: MessageRow, uid: number): void {
    this.#db
      .insert(mailMessages)
      .values({ ...row, uid })
      .onConflictDoNothing()
      .run();
  }
}

/** What a check writes for one kept message: its read state here and there. */
export interface SeenState {
  seen: boolean;
  serverSeen: boolean | null;
}

/**
 * A kept message's read state after a check that found `server` on the
 * server. Only a change there since the last check counts, so reading in
 * Ariadne (which leaves the server's flag alone) or marking unread here
 * lasts until the message is read or marked unread elsewhere. Rows from
 * before the flag was tracked only ever turn read. A message the user
 * opened during the check stays as they left it.
 */
export function mergeSeen(
  row: SeenState,
  server: boolean,
  touched: boolean,
): SeenState {
  if (row.serverSeen === server) return row;
  if (touched) return { seen: row.seen, serverSeen: server };
  const seen = row.serverSeen === null ? row.seen || server : server;
  return { seen, serverSeen: server };
}

type Tx = Pick<WorkspaceDb, 'select' | 'update'>;

/** Writes the server's read flags into the kept rows that need a change. */
function updateSeen(
  tx: Tx,
  seen: ReadonlyMap<number, boolean>,
  touched: ReadonlySet<number>,
): void {
  const rows = tx
    .select({
      uid: mailMessages.uid,
      seen: mailMessages.seen,
      serverSeen: mailMessages.serverSeen,
    })
    .from(mailMessages)
    .all();
  for (const row of rows) {
    const server = seen.get(row.uid);
    if (server === undefined) continue;
    const next = mergeSeen(row, server, touched.has(row.uid));
    if (next === row) continue;
    tx.update(mailMessages)
      .set(next)
      .where(eq(mailMessages.uid, row.uid))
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
    triage: MailTriage.safeParse(row.triage).data ?? null,
    summary: row.summary,
    replied: row.repliedAt !== null,
    messageId: row.messageId || null,
  };
}
