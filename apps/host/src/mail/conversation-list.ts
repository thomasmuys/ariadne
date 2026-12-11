import {
  MAX_MAIL_CONVERSATION_IDS,
  MAX_MAIL_PEOPLE,
  type MailAddress,
  type MailConversationSummary,
  type MailFolder,
} from '@ariadne/contracts';
import { onceEach, toSummary, type MessageRow } from './rows.ts';

/**
 * The rows of folder `home` (the inbox, or a browsed folder): one per
 * conversation with at least one message there, newest first by its
 * newest message, the user's own replies from Sent included in the
 * inbox's. `groups` holds each conversation's messages oldest first,
 * under its key (see `conversationKeys`), which becomes the row's id.
 */
export function summarize(
  groups: Iterable<[number, MessageRow[]]>,
  me: string,
  home: MailFolder = 'inbox',
): MailConversationSummary[] {
  const rows: { row: MailConversationSummary; uid: number }[] = [];
  for (const [key, group] of groups) {
    const row = conversationRow(key, group, me, home);
    // Among mail of the same time, the one the server got last goes first.
    const uid = group.findLast((message) => message.folder === home)?.uid;
    if (row && uid !== undefined) rows.push({ row, uid });
  }
  return rows
    .sort((a, b) => b.row.date.localeCompare(a.row.date) || b.uid - a.uid)
    .map(({ row }) => row);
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
  };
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
