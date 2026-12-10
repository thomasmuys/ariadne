import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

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
});

/** The newest messages in the account's inbox, headers only. */
export const mailMessages = sqliteTable(
  'mail_messages',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    uid: integer('uid').notNull().unique(),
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
    /** `MailTriage`, or null until triage looked at it. */
    triage: text('triage'),
    /** Triage's one-line summary, written by the model. */
    summary: text('summary'),
    /** The reply draft the user is writing; null for none. */
    draft: text('draft'),
    /** When a reply was sent from Ariadne. */
    repliedAt: text('replied_at'),
    /**
     * The Message-ID header, which pages link by; '' when the message has
     * none, null until its headers are read again (kept from before links).
     */
    messageId: text('message_id'),
  },
  (table) => [
    index('mail_messages_date').on(table.date),
    index('mail_messages_message_id').on(table.messageId),
  ],
);
