import {
  MAX_MAIL_MESSAGES,
  MAX_MAIL_SENT_MESSAGES,
  type MailFolder,
} from '@ariadne/contracts';
import type { MailSession } from './imap.ts';
import { parseHeaders } from './parse.ts';
import { INBOX, type MailStore, type NewMessage } from './store.ts';

/** Headers fetched per IMAP command. */
const HEADER_BATCH = 100;
/** Largest header block read for the list; its few fields never need more. */
const MAX_HEADER_BYTES = 64_000;

/** What a check found in one folder, ready for the store. */
interface FolderCheck {
  uidValidity: string;
  /** Messages in the folder on the server. */
  total: number;
  /** Kept UIDs that are no longer among the newest on the server. */
  remove: number[];
  add: NewMessage[];
  /** UIDs kept before and still there. */
  stillThere: number[];
}

/**
 * Reads what changed in folder `box`: the newest `max` messages, headers
 * fetched only for ones not kept yet (or kept from before conversations),
 * and kept ones no longer there.
 */
export async function checkFolder({
  session,
  store,
  folder,
  box,
  max,
  keptValidity,
  progress,
}: {
  session: MailSession;
  store: Pick<MailStore, 'uids' | 'uidsToReread'>;
  folder: MailFolder;
  box: string;
  max: number;
  /** The folder's UIDVALIDITY as kept; another voids every kept UID. */
  keptValidity: string | null;
  /** Hears how many of the headers to read are read, as batches land. */
  progress?: (done: number, of: number) => void;
}): Promise<FolderCheck> {
  const state = await session.folderState(box);
  const known = new Set(
    keptValidity === state.uidValidity ? store.uids(folder) : [],
  );
  const keep = state.uids
    .filter((uid) => Number.isSafeInteger(uid) && uid > 0)
    .sort((a, b) => b - a)
    .slice(0, max);
  const kept = new Set(keep);
  // Messages kept from before links or conversations get their headers
  // read once more.
  const reread = new Set(known.size > 0 ? store.uidsToReread(folder) : []);
  const missing = keep.filter((uid) => !known.has(uid) || reread.has(uid));
  const add: NewMessage[] = [];
  progress?.(0, missing.length);
  for (let at = 0; at < missing.length; at += HEADER_BATCH) {
    if (at > 0) progress?.(at, missing.length);
    const batch = await session.headers(
      box,
      missing.slice(at, at + HEADER_BATCH),
    );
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
        inReplyTo: headers.inReplyTo,
        references: headers.references,
        threadId: fetched.threadId,
        recipients: headers.recipients,
      });
    }
  }
  return {
    uidValidity: state.uidValidity,
    total: state.uids.length,
    remove: [...known].filter((uid) => !kept.has(uid)),
    add,
    stillThere: keep.filter((uid) => known.has(uid)),
  };
}

/**
 * One check of the inbox: new messages come in with their headers, gone
 * ones go, and kept ones take the server's read flag where it changed.
 * Then the Sent folder, so conversations show the user's replies.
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
  const inbox = await checkFolder({
    session,
    store,
    folder: 'inbox',
    box: INBOX,
    max: MAX_MAIL_MESSAGES,
    keptValidity: store.account()?.uidValidity ?? null,
  });
  // New mail still comes in when a server can't say what is read.
  const seen = await session
    .seen(INBOX, inbox.stillThere)
    .catch((error: unknown) => {
      console.warn('[mail] could not read the read flags', error);
      return new Map<number, boolean>();
    });
  if (!current()) return;
  store.applySync({
    uidValidity: inbox.uidValidity,
    remove: inbox.remove,
    add: inbox.add,
    seen,
    touched,
    syncedAt: new Date().toISOString(),
  });
  // The inbox stands without it: a Sent folder that can't be read only
  // leaves the user's replies out of conversations.
  await syncSent({ session, store, current }).catch((error: unknown) =>
    console.warn('[mail] could not check the Sent folder', error),
  );
}

/** One check of the account's Sent folder, if it has one. */
async function syncSent({
  session,
  store,
  current,
}: {
  session: MailSession;
  store: MailStore;
  current: () => boolean;
}): Promise<void> {
  const box = (await session.folder('sent')) ?? null;
  const account = store.account();
  if (box === null) {
    if (current())
      store.applySentSync({
        folder: null,
        uidValidity: null,
        remove: [],
        add: [],
      });
    return;
  }
  const sent = await checkFolder({
    session,
    store,
    folder: 'sent',
    box,
    max: MAX_MAIL_SENT_MESSAGES,
    keptValidity: account?.sentFolder === box ? account.sentUidValidity : null,
  });
  if (!current()) return;
  store.applySentSync({
    folder: box,
    uidValidity: sent.uidValidity,
    remove: sent.remove,
    add: sent.add,
  });
}
