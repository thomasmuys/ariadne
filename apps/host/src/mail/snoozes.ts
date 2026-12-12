import { MAX_MAIL_LATER_DAYS } from '@ariadne/contracts';
import { and, eq, inArray, isNotNull, lte } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { mailMessages } from '../db/mail-schema.ts';
import { RpcError } from '../rpc.ts';
import { MailStore } from './store.ts';

const DAY_MS = 86_400_000;

/**
 * A time the user picked for later, as ISO text the database compares, or
 * why it can't be used: it must be ahead, and within a year.
 */
export function laterTime(at: string, now: Date, what: string): string {
  const time = new Date(at);
  const ms = time.getTime();
  if (Number.isNaN(ms))
    throw new RpcError('bad_request', `Pick a time to ${what}.`);
  if (ms <= now.getTime())
    throw new RpcError('bad_request', `Pick a time from now on to ${what}.`);
  if (ms > now.getTime() + MAX_MAIL_LATER_DAYS * DAY_MS)
    throw new RpcError('bad_request', `Pick a time within a year to ${what}.`);
  // `toISOString` always writes milliseconds, so times compare as text.
  return time.toISOString();
}

/**
 * Snoozed mail. Snoozing marks each inbox message of a conversation with
 * when it comes back; the inbox leaves out a conversation whose messages
 * are all snoozed, so a new message brings it back at once. At its time
 * it comes back unread, listed as if it arrived then. All of it is kept
 * in Ariadne: the server's inbox, and other mail apps, still show it.
 */
export class MailSnoozes {
  readonly #db: WorkspaceDb;
  readonly #store: MailStore;
  readonly #now: () => Date;

  constructor(options: { db: WorkspaceDb; now?: () => Date }) {
    this.#db = options.db;
    this.#store = new MailStore(options.db);
    this.#now = options.now ?? (() => new Date());
  }

  /** Snoozes the inbox conversation message `id` is in until `until`. */
  snooze(id: number, until: string): { until: string } {
    const at = laterTime(until, this.#now(), 'snooze it until');
    const ids = this.#inboxIds(id);
    this.#db
      .update(mailMessages)
      // Keep the last wake time for Unsnooze and Undo until the next wake.
      .set({ snoozedUntil: at })
      .where(inArray(mailMessages.id, ids))
      .run();
    return { until: at };
  }

  /** Puts a snoozed conversation back in the inbox now, where it was. */
  unsnooze(id: number): void {
    const ids = this.#inboxIds(id);
    this.#db
      .update(mailMessages)
      .set({ snoozedUntil: null })
      .where(inArray(mailMessages.id, ids))
      .run();
  }

  /**
   * Brings back what is due: each conversation's newest due message turns
   * unread, and all take the time they came back. Says how many messages
   * came back.
   */
  wake(): number {
    const now = this.#now().toISOString();
    return this.#db.transaction((tx) => {
      const due = tx
        .select({
          id: mailMessages.id,
          date: mailMessages.date,
          until: mailMessages.snoozedUntil,
        })
        .from(mailMessages)
        .where(
          and(
            isNotNull(mailMessages.snoozedUntil),
            lte(mailMessages.snoozedUntil, now),
          ),
        )
        .all();
      if (due.length === 0) return 0;
      const keys = this.#store.conversationKeys();
      const newest = new Map<number, { id: number; date: string }>();
      for (const row of due) {
        const key = keys.get(row.id) ?? row.id;
        const kept = newest.get(key);
        if (!kept || row.date >= kept.date) newest.set(key, row);
        tx.update(mailMessages)
          .set({ snoozedUntil: null, wokeAt: row.until })
          .where(eq(mailMessages.id, row.id))
          .run();
      }
      const unread = [...newest.values()].map((row) => row.id);
      tx.update(mailMessages)
        .set({ seen: false })
        .where(inArray(mailMessages.id, unread))
        .run();
      return due.length;
    });
  }

  /**
   * Ends the snoozes of conversations a new message brought back, so they
   * don't come back a second time later. Says whether any ended.
   */
  settle(): boolean {
    const ids = this.#store.broughtBack();
    if (ids.length === 0) return false;
    this.#db
      .update(mailMessages)
      .set({ snoozedUntil: null })
      .where(inArray(mailMessages.id, ids))
      .run();
    return true;
  }

  /** Whether any mail is snoozed now. */
  any(): boolean {
    return (
      this.#db
        .select({ id: mailMessages.id })
        .from(mailMessages)
        .where(isNotNull(mailMessages.snoozedUntil))
        .limit(1)
        .all().length > 0
    );
  }

  /** The inbox messages of the conversation `id` is in. */
  #inboxIds(id: number): number[] {
    const found = this.#store.conversation(id);
    if (!found)
      throw new RpcError(
        'bad_request',
        'That conversation is no longer there.',
      );
    if (found.home !== 'inbox')
      throw new RpcError(
        'bad_request',
        'Only conversations in the inbox can be snoozed.',
      );
    return found.messages
      .filter((message) => message.folder === 'inbox')
      .map((message) => message.id);
  }
}
