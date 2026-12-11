import {
  MAX_MAIL_CONVERSATION_IDS,
  MAX_MAIL_PEOPLE,
  type MailAddress,
  type MailConversationSummary,
  type MailFolder,
} from '@ariadne/contracts';
import { onceEach, toSummary, type MessageRow } from './rows.ts';

/** Which conversations a list takes by their snooze: none, the rest, or only those. */
export type SnoozedRows = 'hide' | 'only' | 'keep';

/**
 * When a conversation's messages in `home` come back from a snooze, or
 * undefined when one of them is not snoozed: a message that came in
 * since brought it back.
 */
export function snoozedUntil(
  group: readonly MessageRow[],
  home: MailFolder,
): string | undefined {
  let until: string | undefined;
  for (const row of group) {
    if (row.folder !== home) continue;
    if (row.snoozedUntil === null) return undefined;
    if (until === undefined || row.snoozedUntil < until)
      until = row.snoozedUntil;
  }
  return until;
}

/**
 * The rows of folder `home` (the inbox, or a browsed folder): one per
 * conversation with at least one message there, newest first by its
 * newest message (or when it came back from a snooze, if later), the
 * user's own replies from Sent included in the inbox's. `groups` holds
 * each conversation's messages oldest first, under its key (see
 * `conversationKeys`), which becomes the row's id. Snoozed ones are left
 * out, or listed alone (`snoozed: 'only'`), the first back first.
 */
export function summarize(
  groups: Iterable<[number, MessageRow[]]>,
  me: string,
  home: MailFolder = 'inbox',
  snoozed: SnoozedRows = 'hide',
): MailConversationSummary[] {
  const rows: { row: MailConversationSummary; uid: number; at: string }[] = [];
  for (const [key, group] of groups) {
    const until = snoozedUntil(group, home);
    if (!listed(until, snoozed)) continue;
    const row = conversationRow(key, group, me, home);
    // Among mail of the same time, the one the server got last goes first.
    const uid = group.findLast((message) => message.folder === home)?.uid;
    if (!row || uid === undefined) continue;
    if (until !== undefined) row.snoozedUntil = until;
    rows.push({ row, uid, at: sortsAt(row, until, snoozed) });
  }
  const sign = snoozed === 'only' ? -1 : 1;
  return rows
    .sort((a, b) => sign * b.at.localeCompare(a.at) || b.uid - a.uid)
    .map(({ row }) => row);
}

function listed(until: string | undefined, snoozed: SnoozedRows): boolean {
  if (snoozed === 'keep') return true;
  return (until !== undefined) === (snoozed === 'only');
}

/** The time a row sorts by: its newest mail, or when it comes or came back. */
function sortsAt(
  row: MailConversationSummary,
  until: string | undefined,
  snoozed: SnoozedRows,
): string {
  if (snoozed === 'only') return until ?? '';
  return row.wokeAt && row.wokeAt > row.date ? row.wokeAt : row.date;
}

function conversationRow(
  key: number,
  group: readonly MessageRow[],
  me: string,
  home: MailFolder,
): MailConversationSummary | undefined {
  const inbox = group.filter((row) => row.folder === home);
  const newestInbox = inbox.at(-1);
  const newest = group.at(-1);
  if (!newestInbox || !newest) return undefined;
  const unread = inbox.filter((row) => !row.seen).length;
  const sentLast = newest.folder === 'sent';
  const listed = toSummary(newestInbox);
  return {
    ...listed,
    id: key,
    // The subject the conversation started with, as mail apps show it.
    subject: group[0]?.subject ?? listed.subject,
    from: sentLast
      ? { name: newest.fromName, address: newest.fromAddress }
      : listed.from,
    date: newest.date,
    seen: unread === 0,
    // Answered from Ariadne, or the user wrote last.
    replied: inbox.some((row) => row.repliedAt !== null) || sentLast,
    count: onceEach(group).length,
    unread,
    people: people(group, me),
    messageIds: [
      ...new Set(
        group.flatMap((row) => (row.messageId ? [row.messageId] : [])),
      ),
    ].slice(-MAX_MAIL_CONVERSATION_IDS),
    recipients: newest.recipients,
    ...wokeAt(inbox),
  };
}

/** When the conversation last came back from a snooze, if it did. */
function wokeAt(rows: readonly MessageRow[]): { wokeAt?: string } {
  let at: string | undefined;
  for (const row of rows)
    if (row.wokeAt !== null && (at === undefined || row.wokeAt > at))
      at = row.wokeAt;
  return at === undefined ? {} : { wokeAt: at };
}

/** Who wrote, each once by address, first to write first; the user too. */
function people(group: readonly MessageRow[], me: string): MailAddress[] {
  const seen = new Set<string>();
  const found: MailAddress[] = [];
  for (const row of group) {
    const key = row.fromAddress.toLowerCase() || row.fromName;
    if (seen.has(key)) continue;
    seen.add(key);
    found.push({ name: row.fromName, address: row.fromAddress });
  }
  // The user goes last, as mail apps write "Ann, Bob, me".
  const mine = found.findIndex(
    (person) => person.address.toLowerCase() === me.toLowerCase(),
  );
  const user = mine === -1 ? [] : found.splice(mine, 1);
  return [...found.slice(0, MAX_MAIL_PEOPLE - user.length), ...user];
}
