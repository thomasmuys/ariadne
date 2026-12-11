import {
  MAX_MAIL_RECIPIENTS,
  type MailAddress,
  type MailFolder,
  type MailReplyKind,
} from '@ariadne/contracts';
import type { MailThread } from './parse.ts';

/** What a reply's default recipients are worked out from. */
export interface RepliedMessage {
  folder: MailFolder;
  from: MailAddress;
  thread: Pick<MailThread, 'replyTo' | 'to' | 'cc'>;
  /** The account's address, which a reply never goes back to. */
  me: string;
}

/**
 * Each address once, case aside, leaving out those in `skip` (which it
 * adds to) and keeping at most `limit`.
 */
export function onceEach(
  addresses: readonly MailAddress[],
  skip = new Set<string>(),
  limit = MAX_MAIL_RECIPIENTS,
): MailAddress[] {
  const kept: MailAddress[] = [];
  for (const entry of addresses) {
    const key = entry.address.toLowerCase();
    if (!entry.address || skip.has(key) || kept.length >= limit) continue;
    skip.add(key);
    kept.push(entry);
  }
  return kept;
}

/**
 * Who a reply of `kind` goes to, as mail apps do it. Reply answers the
 * Reply-To address, else the sender; Reply all adds everyone in To and Cc
 * but the user. A message the user sent (from Sent) is answered to the
 * people it went to. A forward starts with nobody. Never more than a mail
 * can go to.
 */
export function replyRecipients({
  kind,
  message: { folder, from, thread, me },
}: {
  kind: MailReplyKind;
  message: RepliedMessage;
}): { to: MailAddress[]; cc: MailAddress[] } {
  if (kind === 'forward') return { to: [], cc: [] };
  const skip = new Set(me ? [me.toLowerCase()] : []);
  const mine = folder === 'sent';
  const first = mine ? thread.to : [thread.replyTo ?? from];
  if (kind === 'reply')
    return { to: onceEach(first, skip, MAX_MAIL_RECIPIENTS), cc: [] };
  const to = onceEach(
    mine ? thread.to : [...first, ...thread.to],
    skip,
    MAX_MAIL_RECIPIENTS,
  );
  const cc = onceEach(thread.cc, skip, MAX_MAIL_RECIPIENTS - to.length);
  return { to, cc };
}

/** Characters that would cut a name into a second entry in a field. */
const CUTS_ENTRY = /[,;<>"]+/g;

/**
 * Addresses as a To or Cc field holds them: `Ann Lee <ann@example.com>`,
 * or the address alone, cut by commas. Names come from the sender, so
 * anything that would start another entry is taken out.
 */
export function recipientField(addresses: readonly MailAddress[]): string {
  return addresses
    .map(({ name, address }) => {
      const clean = name.replace(CUTS_ENTRY, ' ').replace(/\s+/g, ' ').trim();
      return clean ? `${clean} <${address}>` : address;
    })
    .join(', ');
}
