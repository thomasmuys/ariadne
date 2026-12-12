import { NEEDS_YOU_KINDS } from '@ariadne/contracts';
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

// Apart from schema.ts, which is near its size budget. drizzle.config.ts
// and `openDatabase` read every schema file.

/**
 * The user's own state of each item that waits on them in Needs you (epic
 * #898). The items themselves come from their sources (runs); a row exists
 * while its item does, so the host can tell when one leaves, also across
 * restarts, and keeps what its history entry needs then.
 */
export const needsYouState = sqliteTable(
  'needs_you_state',
  {
    /** The item's `NeedsYouKey`. */
    key: text('key').primaryKey(),
    /** What the item belongs to in its source (`run:<id>`), checked together. */
    scope: text('scope').notNull(),
    kind: text('kind', { enum: NEEDS_YOU_KINDS }).notNull(),
    projectId: text('project_id'),
    runId: text('run_id'),
    title: text('title').notNull(),
    waitingSince: text('waiting_since').notNull(),
    readAt: text('read_at'),
    snoozedUntil: text('snoozed_until'),
    /** Set when the user marked it done: it stays hidden while it lasts. */
    doneAt: text('done_at'),
  },
  (table) => [index('needs_you_state_scope').on(table.scope)],
);

/**
 * What left Needs you, and how, kept for `NEEDS_YOU_HISTORY_DAYS`. No
 * foreign keys: an entry outlives its project, like `task_activity`.
 */
export const needsYouHistory = sqliteTable(
  'needs_you_history',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    key: text('key').notNull(),
    kind: text('kind', { enum: NEEDS_YOU_KINDS }).notNull(),
    projectId: text('project_id'),
    runId: text('run_id'),
    title: text('title').notNull(),
    outcome: text('outcome', {
      enum: ['answered', 'done', 'resolved'],
    }).notNull(),
    answer: text('answer'),
    waitingSince: text('waiting_since').notNull(),
    leftAt: text('left_at').notNull(),
  },
  (table) => [index('needs_you_history_left').on(table.leftAt)],
);
