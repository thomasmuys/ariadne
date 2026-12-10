import { MAX_MAIL_MESSAGES } from '@ariadne/contracts';
import type { MailSession } from './imap.ts';
import { parseHeaders } from './parse.ts';
import type { MailStore, NewMessage } from './store.ts';

/** Headers fetched per IMAP command. */
const HEADER_BATCH = 100;
/** Largest header block read for the list; three fields never need more. */
const MAX_HEADER_BYTES = 64_000;

/**
 * One check of the inbox: new messages come in with their headers, gone
 * ones go, and kept ones take the server's read flag where it changed.
 * `current` says whether the account is still the one the check started
 * with; `touched` holds UIDs the user opened in Ariadne meanwhile, whose
 * read state stays as the user left it.
 */
export async function syncInbox({
  session,
  store,
  current,
  touched,
}: {
  session: MailSession;
  store: MailStore;
  current: () => boolean;
  touched: ReadonlySet<number>;
}): Promise<void> {
  const inbox = await session.inbox();
  const stored = store.account();
  const known = new Set(
    stored?.uidValidity === inbox.uidValidity ? store.uids() : [],
  );
  const keep = inbox.uids
    .filter((uid) => Number.isSafeInteger(uid) && uid > 0)
    .sort((a, b) => b - a)
    .slice(0, MAX_MAIL_MESSAGES);
  const kept = new Set(keep);
  // Messages kept from before links get their Message-ID read once.
  const unread = new Set(known.size > 0 ? store.uidsWithoutMessageId() : []);
  const missing = keep.filter((uid) => !known.has(uid) || unread.has(uid));
  const add: NewMessage[] = [];
  for (let at = 0; at < missing.length; at += HEADER_BATCH) {
    const batch = await session.headers(missing.slice(at, at + HEADER_BATCH));
    for (const fetched of batch) {
      if (!kept.has(fetched.uid)) continue;
      const headers = await parseHeaders(
        fetched.headers.subarray(0, MAX_HEADER_BYTES),
      );
      // The sender writes the Date header: one from the future would stay
      // on top for good, so it never goes past when the server got it.
      const received = fetched.internalDate ?? new Date();
      const date =
        headers.date && headers.date < received ? headers.date : received;
      add.push({
        uid: fetched.uid,
        from: headers.from,
        subject: headers.subject,
        date: date.toISOString(),
        seen: fetched.seen,
        messageId: headers.messageId ?? null,
      });
    }
  }
  // New mail still comes in when a server can't say what is read.
  const seen = await session
    .seen(keep.filter((uid) => known.has(uid)))
    .catch((error: unknown) => {
      console.warn('[mail] could not read the read flags', error);
      return new Map<number, boolean>();
    });
  if (!current()) return;
  store.applySync({
    uidValidity: inbox.uidValidity,
    remove: [...known].filter((uid) => !kept.has(uid)),
    add,
    seen,
    touched,
    syncedAt: new Date().toISOString(),
  });
}
