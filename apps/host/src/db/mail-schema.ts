import { isNotNull } from 'drizzle-orm';
import {
  index,
  integer,
  sqliteTable,
  text,
  unique,
} from 'drizzle-orm/sqlite-core';

// Mail lives apart from schema.ts, which is at its size budget.
// drizzle.config.ts and `openDatabase` read every schema file.

/**
 * The one connected mail account: its IMAP server and user name. Its app
 * password or Microsoft sign-in is never stored here; the desktop app
 * keeps it in the OS keychain. `id` is always 1.
 */
export const mailAccounts = sqliteTable('mail_accounts', {
  id: integer('id').primaryKey(),
  host: text('host').notNull(),
  port: integer('port').notNull(),
  user: text('user').notNull(),
  /** The inbox's UIDVALIDITY when it last synced; UIDs from another are void. */
  uidValidity: text('uid_validity'),
  syncedAt: text('synced_at'),
  /** Where replies go out; null for accounts connected before replies. */
  smtpHost: text('smtp_host'),
  smtpPort: integer('smtp_port'),
  /** `MailSignIn`: an app password, or a Microsoft account. */
  signIn: text('sign_in').notNull().default('password'),
  /** The Sent folder's path when it last synced; null without one. */
  sentFolder: text('sent_folder'),
  /** The Sent folder's UIDVALIDITY when it last synced. */
  sentUidValidity: text('sent_uid_validity'),
});

/**
 * The newest messages in the account's inbox, and in its Sent folder so
 * conversations show the user's own replies; headers only.
 */
export const mailMessages = sqliteTable(
  'mail_messages',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** `MailFolder`: `inbox`, or `sent` for the account's Sent folder. */
    folder: text('folder').notNull().default('inbox'),
    /** The message's UID in its folder. */
    uid: integer('uid').notNull(),
    fromName: text('from_name').notNull(),
    fromAddress: text('from_address').notNull(),
    subject: text('subject').notNull(),
    date: text('date').notNull(),
    /** Read in Ariadne, or read on the server as of the last check. */
    seen: integer('seen', { mode: 'boolean' }).notNull(),
    /**
     * The server's \Seen flag at the last check, so a check takes only what
     * changed there and keeps what the user did in Ariadne. Null for
     * messages kept from before it was tracked.
     */
    serverSeen: integer('server_seen', { mode: 'boolean' }),
    /** The next \Seen value to send, null when no local change is waiting. */
    pendingSeen: integer('pending_seen', { mode: 'boolean' }),
    /** `MailTriage`, or null until triage looked at it. */
    triage: text('triage'),
    /** Triage's one-line summary, written by the model. */
    summary: text('summary'),
    /** The reply draft the user is writing; null for none. */
    draft: text('draft'),
    /**
     * The draft's `MailReplyHead` as JSON: reply, reply all or forward, and
     * its To, Cc and Bcc as typed. Null for a plain reply to the sender.
     */
    draftHead: text('draft_head'),
    /** When a reply was sent from Ariadne. */
    repliedAt: text('replied_at'),
    /** When it was forwarded from Ariadne. */
    forwardedAt: text('forwarded_at'),
    /**
     * The Message-ID header, which pages link by; '' when the message has
     * none, null until its headers are read again (kept from before links).
     */
    messageId: text('message_id'),
    /** The In-Reply-To header's Message-ID; '' for none. */
    inReplyTo: text('in_reply_to'),
    /**
     * The References header's Message-IDs, space-separated, capped; '' for
     * none, null until the headers are read again (kept from before
     * conversations).
     */
    refs: text('refs'),
    /** The server's thread id (Gmail's X-GM-THRID, or THREADID); '' for none. */
    threadId: text('thread_id'),
    /** Who it went to, To and Cc on one line, as the conversation shows it. */
    recipients: text('recipients').notNull().default(''),
    /**
     * While its conversation is snoozed: when it comes back to the inbox.
     * Kept in Ariadne only; the server's inbox still holds the message.
     */
    snoozedUntil: text('snoozed_until'),
    /** When it came back from a snooze, which lists it as if it arrived then. */
    wokeAt: text('woke_at'),
  },
  (table) => [
    unique('mail_messages_folder_uid').on(table.folder, table.uid),
    index('mail_messages_pending_seen')
      .on(table.folder, table.pendingSeen, table.uid)
      .where(isNotNull(table.pendingSeen)),
    index('mail_messages_date').on(table.date),
    index('mail_messages_message_id').on(table.messageId),
    index('mail_messages_snoozed_until').on(table.snoozedUntil),
  ],
);

/**
 * New mail not yet sent: what the user typed in the Mail view, or what an
 * agent or the assistant wrote for them. To, Cc and Bcc as typed, cut by
 * commas. Only the user's press of Send sends one, and that deletes it.
 */
export const mailDrafts = sqliteTable(
  'mail_drafts',
  {
    id: text('id').primaryKey(),
    to: text('to').notNull(),
    cc: text('cc').notNull(),
    bcc: text('bcc').notNull(),
    subject: text('subject').notNull(),
    text: text('text').notNull(),
    /** An agent's name, `Assistant`, or null for the user. */
    writtenBy: text('written_by'),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('mail_drafts_updated').on(table.updatedAt)],
);

/**
 * The account's folders as the server last listed them, with their counts,
 * so the folder list shows at once and offline. A browsed folder's newest
 * `keep` messages are kept in `mail_messages` under `folder:<id>`.
 */
export const mailFolders = sqliteTable(
  'mail_folders',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** The folder's full path on the server; `INBOX` for the inbox. */
    path: text('path').notNull(),
    /** Its own name, the last part of its path. */
    name: text('name').notNull(),
    /** `MailFolderRole`, or null for the user's own folders. */
    role: text('role'),
    depth: integer('depth').notNull(),
    selectable: integer('selectable', { mode: 'boolean' }).notNull(),
    /** Where the server lists it, among the others. */
    position: integer('position').notNull(),
    /** Messages and unread ones in it, as the server last counted them. */
    total: integer('total').notNull().default(0),
    unseen: integer('unseen').notNull().default(0),
    /** Its UIDVALIDITY when its messages were last read; another voids their UIDs. */
    uidValidity: text('uid_validity'),
    /** How many of its newest messages Ariadne keeps; 0 until it is opened. */
    keep: integer('keep').notNull().default(0),
  },
  (table) => [unique('mail_folders_path').on(table.path)],
);

/**
 * Mail the user wrote to go out later: new mail, or a reply or forward of
 * a kept message. It holds everything it needs, so a check that drops the
 * message it answers can't lose it; it goes when `nextTry` comes, while
 * Ariadne runs, and its row goes once it is sent.
 */
export const mailScheduled = sqliteTable(
  'mail_scheduled',
  {
    id: text('id').primaryKey(),
    /** `MailScheduledKind`: new, reply, replyAll or forward. */
    kind: text('kind').notNull(),
    /** The `mail_messages` row an answer answers; null for new mail. */
    answers: integer('answers'),
    /** That message's Message-ID, to find it again after a resync; '' for none. */
    answersHeader: text('answers_header').notNull().default(''),
    /** Addresses as JSON arrays, checked when it was scheduled. */
    to: text('to').notNull(),
    cc: text('cc').notNull(),
    bcc: text('bcc').notNull(),
    subject: text('subject').notNull(),
    /** The user's own words. */
    text: text('text').notNull(),
    sendAt: text('send_at').notNull(),
    /** `MailScheduledState`: waiting, sending or failed. */
    state: text('state').notNull().default('waiting'),
    error: text('error'),
    /** When the next check sends it; null once Ariadne stopped trying. */
    nextTry: text('next_try'),
    tries: integer('tries').notNull().default(0),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('mail_scheduled_next_try').on(table.nextTry)],
);

/** One account's successful requests, independent of the messages still in its folders. */
export const mailUnsubscribes = sqliteTable('mail_unsubscribes', {
  key: text('key').primaryKey(),
  unsubscribedAt: text('unsubscribed_at').notNull(),
  accountId: integer('account_id')
    .notNull()
    .references(() => mailAccounts.id, { onDelete: 'cascade' }),
});
