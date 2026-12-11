import {
  MailReplyHead,
  MailSignIn,
  type MailAccount,
  type MailConversationMessage,
  type MailConversationSummary,
  type MailFolder,
  type MailSummary,
  type MailTriage,
} from '@ariadne/contracts';
import { and, desc, eq, inArray, isNull, or } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { mailAccounts, mailMessages } from '../db/mail-schema.ts';
import { conversationKeys } from './conversations.ts';
import type { MessagePlace } from './imap.ts';
import { summarize } from './conversation-list.ts';
import { folderOf, onceEach, toSummary, type MessageRow } from './rows.ts';

const ACCOUNT_ID = 1;

/** The stored account, with what syncing remembers about its folders. */
export interface StoredAccount extends MailAccount {
  uidValidity: string | null;
  syncedAt: string | null;
  /** The Sent folder's path at the last check; null without one. */
  sentFolder: string | null;
  sentUidValidity: string | null;
}

/** A message's list row before it is stored. */
export type NewMessage = Pick<
  MailSummary,
  'from' | 'subject' | 'date' | 'seen' | 'messageId'
> & {
  uid: number;
  /** The headers that tie it to a conversation; left out for none. */
  inReplyTo?: string | undefined;
  references?: readonly string[] | undefined;
  threadId?: string | undefined;
  /** To and Cc on one line. */
  recipients?: string | undefined;
};

/** A stored message: its list row, server UID, draft and when it was answered. */
export type StoredMessage = Omit<MailConversationMessage, 'drafted'> & {
  uid: number;
  draft: string | null;
  /** The draft's kind and fields; null for a plain reply to the sender. */
  draftHead: MailReplyHead | null;
  repliedAt: string | null;
  forwardedAt: string | null;
};

/** Where a stored message is on the server: its folder's path and UID. */
export interface MessageAt extends MessagePlace {
  /** That folder's UIDVALIDITY as Ariadne listed it. */
  uidValidity: string | null;
}

/** The server folder the inbox is. */
export const INBOX = 'INBOX';

const inInbox = eq(mailMessages.folder, 'inbox');

export type { MessageRow };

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
    const { sentFolder, sentUidValidity } = row;
    return {
      host,
      port,
      user,
      smtp,
      signIn,
      uidValidity,
      syncedAt,
      sentFolder,
      sentUidValidity,
    };
  }

  /** Where a kept message is on the server, or undefined once it is gone. */
  where(row: Pick<StoredMessage, 'folder' | 'uid'>): MessageAt | undefined {
    const account = this.account();
    if (!account) return undefined;
    if (row.folder === 'inbox')
      return { box: INBOX, uid: row.uid, uidValidity: account.uidValidity };
    return account.sentFolder === null
      ? undefined
      : {
          box: account.sentFolder,
          uid: row.uid,
          uidValidity: account.sentUidValidity,
        };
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
          sentFolder: null,
          sentUidValidity: null,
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

  /** The inbox's conversations, newest first. */
  list(): MailConversationSummary[] {
    return summarize(this.#grouped(), this.account()?.user ?? '');
  }

  /** The inbox messages, newest first, one row each. */
  messages(): MailSummary[] {
    return this.#db
      .select()
      .from(mailMessages)
      .where(inInbox)
      .orderBy(desc(mailMessages.date), desc(mailMessages.uid))
      .all()
      .map(toSummary);
  }

  /** How many listed conversations have unread mail. */
  unread(): number {
    let unread = 0;
    for (const group of this.#grouped().values())
      if (group.some((row) => row.folder === 'inbox' && !row.seen)) unread += 1;
    return unread;
  }

  /**
   * The conversation message `id` is in, oldest first, or undefined when
   * the message is gone. A message kept twice (sent to oneself, in the
   * inbox and in Sent) shows once, from the inbox.
   */
  conversation(
    id: number,
  ): { key: number; messages: StoredMessage[] } | undefined {
    const groups = this.#grouped();
    for (const [key, group] of groups)
      if (group.some((row) => row.id === id))
        return { key, messages: onceEach(group).map(toStored) };
    return undefined;
  }

  /** The conversation of each kept message, by message id. */
  conversationKeys(): Map<number, number> {
    const keys = new Map<number, number>();
    for (const [key, group] of this.#grouped())
      for (const row of group) keys.set(row.id, key);
    return keys;
  }

  find(id: number): StoredMessage | undefined {
    const row = this.#db
      .select()
      .from(mailMessages)
      .where(eq(mailMessages.id, id))
      .get();
    return row && toStored(row);
  }

  /** Every kept message by conversation, each group oldest first. */
  #grouped(): Map<number, MessageRow[]> {
    const rows = this.#db
      .select()
      .from(mailMessages)
      .orderBy(mailMessages.date, mailMessages.id)
      .all()
      .map((row) => ({ ...row, folder: folderOf(row.folder) }));
    const keys = conversationKeys(rows);
    const groups = new Map<number, MessageRow[]>();
    for (const row of rows) {
      const key = keys.get(row.id) ?? row.id;
      const group = groups.get(key);
      if (group) group.push(row);
      else groups.set(key, [row]);
    }
    return groups;
  }

  /** Unread messages triage has not labelled yet, newest first. */
  untriaged(limit: number): number[] {
    return this.#db
      .select({ id: mailMessages.id })
      .from(mailMessages)
      .where(
        and(inInbox, eq(mailMessages.seen, false), isNull(mailMessages.triage)),
      )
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

  /**
   * Keeps the draft's text, and its kind and fields when given; a null
   * draft drops both.
   */
  setDraft(id: number, draft: string | null, head?: MailReplyHead): void {
    const draftHead =
      draft === null ? null : head && JSON.stringify(MailReplyHead.parse(head));
    this.#db
      .update(mailMessages)
      .set({ draft, ...(draftHead === undefined ? {} : { draftHead }) })
      .where(eq(mailMessages.id, id))
      .run();
  }

  /** The reply went out: the draft goes and the message counts as answered. */
  markReplied(id: number, at: string): void {
    this.#db
      .update(mailMessages)
      .set({ draft: null, draftHead: null, repliedAt: at })
      .where(eq(mailMessages.id, id))
      .run();
  }

  /** The forward went out: the draft goes. */
  markForwarded(id: number, at: string): void {
    this.#db
      .update(mailMessages)
      .set({ draft: null, draftHead: null, forwardedAt: at })
      .where(eq(mailMessages.id, id))
      .run();
  }

  /** The UIDs kept from `folder`. */
  uids(folder: MailFolder): number[] {
    return this.#db
      .select({ uid: mailMessages.uid })
      .from(mailMessages)
      .where(eq(mailMessages.folder, folder))
      .all()
      .map((row) => row.uid);
  }

  /**
   * Messages kept from before links or conversations, whose Message-ID or
   * References were never read.
   */
  uidsToReread(folder: MailFolder): number[] {
    return this.#db
      .select({ uid: mailMessages.uid })
      .from(mailMessages)
      .where(
        and(
          eq(mailMessages.folder, folder),
          or(isNull(mailMessages.messageId), isNull(mailMessages.refs)),
        ),
      )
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
      if (account.uidValidity !== uidValidity)
        tx.delete(mailMessages).where(inInbox).run();
      replaceRows(tx, 'inbox', remove, add);
      if (account.uidValidity === uidValidity && seen.size > 0)
        updateSeen(tx, seen, touched);
      tx.update(mailAccounts).set({ uidValidity, syncedAt }).run();
    });
  }

  /**
   * Writes what a check of the Sent folder found, as `applySync` does for
   * the inbox; a new path or UIDVALIDITY voids every kept UID. Without a
   * Sent folder (`folder` null) its messages go.
   */
  applySentSync({
    folder,
    uidValidity,
    remove,
    add,
  }: {
    folder: string | null;
    uidValidity: string | null;
    remove: number[];
    add: NewMessage[];
  }): void {
    this.#db.transaction((tx) => {
      const account = tx
        .select({
          folder: mailAccounts.sentFolder,
          uidValidity: mailAccounts.sentUidValidity,
        })
        .from(mailAccounts)
        .get();
      if (!account) return;
      const inSent = eq(mailMessages.folder, 'sent');
      if (account.folder !== folder || account.uidValidity !== uidValidity)
        tx.delete(mailMessages).where(inSent).run();
      if (folder !== null) replaceRows(tx, 'sent', remove, add);
      tx.update(mailAccounts)
        .set({ sentFolder: folder, sentUidValidity: uidValidity })
        .run();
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

type Tx = Pick<WorkspaceDb, 'select' | 'update' | 'insert' | 'delete'>;

/** Most References kept per message: the newest, as a reply carries them. */
const MAX_REFS = 20;

/**
 * Takes `remove` out of `folder` and writes `add` in. A message already
 * kept only takes its headers again (read again for links and
 * conversations), never its read state, triage or draft.
 */
function replaceRows(
  tx: Tx,
  folder: MailFolder,
  remove: readonly number[],
  add: readonly NewMessage[],
): void {
  const here = eq(mailMessages.folder, folder);
  for (let at = 0; at < remove.length; at += 500) {
    tx.delete(mailMessages)
      .where(and(here, inArray(mailMessages.uid, remove.slice(at, at + 500))))
      .run();
  }
  for (const message of add) {
    const links = {
      messageId: message.messageId ?? '',
      inReplyTo: message.inReplyTo ?? '',
      refs: (message.references ?? []).slice(-MAX_REFS).join(' '),
      threadId: message.threadId ?? '',
      recipients: message.recipients ?? '',
    };
    tx.insert(mailMessages)
      .values({
        folder,
        uid: message.uid,
        fromName: message.from.name,
        fromAddress: message.from.address,
        subject: message.subject,
        date: message.date,
        // The user's own mail is never unread.
        seen: folder === 'sent' || message.seen,
        serverSeen: message.seen,
        ...links,
      })
      .onConflictDoUpdate({
        target: [mailMessages.folder, mailMessages.uid],
        set: links,
      })
      .run();
  }
}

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
    .where(inInbox)
    .all();
  for (const row of rows) {
    const server = seen.get(row.uid);
    if (server === undefined) continue;
    const next = mergeSeen(row, server, touched.has(row.uid));
    if (next === row) continue;
    tx.update(mailMessages)
      .set(next)
      .where(and(inInbox, eq(mailMessages.uid, row.uid)))
      .run();
  }
}

function toStored(row: MessageRow): StoredMessage {
  return {
    ...toSummary(row),
    recipients: row.recipients,
    uid: row.uid,
    draft: row.draft,
    draftHead: row.draft === null ? null : headOf(row.draftHead),
    repliedAt: row.repliedAt,
    forwardedAt: row.forwardedAt,
  };
}

/** A stored draft head, or null when there is none or it no longer reads. */
function headOf(json: string | null): MailReplyHead | null {
  if (json === null) return null;
  try {
    return MailReplyHead.safeParse(JSON.parse(json)).data ?? null;
  } catch {
    // Written by this store as JSON; a broken one counts as none.
    return null;
  }
}
