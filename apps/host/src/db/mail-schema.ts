import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

// Mail lives apart from schema.ts, which is at its size budget.
// drizzle.config.ts and `openDatabase` read every schema file.

/**
 * The one connected mail account: its IMAP server and user name. The app
 * password is never stored here; the desktop app keeps it in the OS
 * keychain. `id` is always 1.
 */
export const mailAccounts = sqliteTable('mail_accounts', {
  id: integer('id').primaryKey(),
  host: text('host').notNull(),
  port: integer('port').notNull(),
  user: text('user').notNull(),
  /** The inbox's UIDVALIDITY when it last synced; UIDs from another are void. */
  uidValidity: text('uid_validity'),
  syncedAt: text('synced_at'),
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
    seen: integer('seen', { mode: 'boolean' }).notNull(),
  },
  (table) => [index('mail_messages_date').on(table.date)],
);
