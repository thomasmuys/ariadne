import {
  integer,
  primaryKey,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';

/**
 * Pages, tasks and conversations starred for the sidebar, in the order they
 * were starred. `itemId` points at `pages`, `tasks` or `conversations`
 * depending on `kind`, so it has no foreign key. Reads leave out deleted
 * items; the next change clears them.
 */
export const favourites = sqliteTable(
  'favourites',
  {
    kind: text('kind', { enum: ['page', 'task', 'conversation'] }).notNull(),
    itemId: text('item_id').notNull(),
    position: integer('position').notNull(),
  },
  (table) => [primaryKey({ columns: [table.kind, table.itemId] })],
);

/**
 * Pages, tasks, conversations, mail messages and agent runs the user
 * opened, newest last; trimmed to the latest few. A message's `itemId` is
 * its `mail_messages.id` as text.
 */
export const recentItems = sqliteTable(
  'recent_items',
  {
    kind: text('kind', {
      enum: ['page', 'task', 'conversation', 'mail', 'run'],
    }).notNull(),
    itemId: text('item_id').notNull(),
    /** Grows with every open, so order never depends on the clock. */
    sequence: integer('sequence').notNull(),
  },
  (table) => [primaryKey({ columns: [table.kind, table.itemId] })],
);
