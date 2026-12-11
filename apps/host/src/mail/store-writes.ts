import type { MailFolder, MailSummary } from '@ariadne/contracts';
import { and, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { mailMessages, mailScheduled } from '../db/mail-schema.ts';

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

export type Tx = Pick<WorkspaceDb, 'select' | 'update' | 'insert' | 'delete'>;

/** Most References kept per message: the newest, as a reply carries them. */
const MAX_REFS = 20;

/**
 * Takes `remove` out of `folder` and writes `add` in. A message already
 * kept only takes its headers again (read again for links and
 * conversations), never its read state, triage or draft.
 */
export function replaceRows(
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
export function updateSeen(
  tx: Tx,
  folder: MailFolder,
  seen: ReadonlyMap<number, boolean>,
  touched: ReadonlySet<number>,
): void {
  const here = eq(mailMessages.folder, folder);
  const rows = tx
    .select({
      uid: mailMessages.uid,
      seen: mailMessages.seen,
      serverSeen: mailMessages.serverSeen,
    })
    .from(mailMessages)
    .where(here)
    .all();
  for (const row of rows) {
    const server = seen.get(row.uid);
    if (server === undefined) continue;
    const next = mergeSeen(row, server, touched.has(row.uid));
    if (next === row) continue;
    tx.update(mailMessages)
      .set(next)
      .where(and(here, eq(mailMessages.uid, row.uid)))
      .run();
  }
}

/** A snooze kept by the snoozed message's Message-ID. */
interface KeptSnooze {
  messageId: string;
  snoozedUntil: string | null;
  wokeAt: string | null;
}

/** The inbox's snoozes and wake times, by Message-ID, before its rows go. */
export function snoozesOf(tx: Tx): KeptSnooze[] {
  return tx
    .select({
      messageId: mailMessages.messageId,
      snoozedUntil: mailMessages.snoozedUntil,
      wokeAt: mailMessages.wokeAt,
    })
    .from(mailMessages)
    .where(
      and(
        eq(mailMessages.folder, 'inbox'),
        isNotNull(mailMessages.messageId),
        ne(mailMessages.messageId, ''),
      ),
    )
    .all()
    .flatMap(({ messageId, ...kept }) =>
      messageId && (kept.snoozedUntil !== null || kept.wokeAt !== null)
        ? [{ messageId, ...kept }]
        : [],
    );
}

/** Puts kept snoozes back on the inbox's rows with the same Message-ID. */
export function restoreSnoozes(tx: Tx, kept: readonly KeptSnooze[]): void {
  for (const { messageId, ...snooze } of kept)
    tx.update(mailMessages)
      .set(snooze)
      .where(
        and(
          eq(mailMessages.folder, 'inbox'),
          eq(mailMessages.messageId, messageId),
        ),
      )
      .run();
}

/** Why scheduled mail stopped when its account went. */
const ACCOUNT_GONE =
  'The mail account was disconnected. Edit or Cancel it, or Send now from the account connected now.';

/**
 * Holds every scheduled mail that has not gone out as the account goes,
 * so none leaves from another account by itself.
 */
export function holdScheduled(tx: Tx): void {
  tx.update(mailScheduled)
    .set({ state: 'failed', error: ACCOUNT_GONE, nextTry: null })
    .where(ne(mailScheduled.state, 'sending'))
    .run();
}
