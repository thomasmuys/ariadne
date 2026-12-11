import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { agentRuns } from './schema.ts';

// Review comments live apart from schema.ts, which is at its size budget.
// drizzle.config.ts and `openDatabase` read every schema file.

/**
 * Comments on lines of a run's changes. Drafts have no `sentAt`; sending the
 * review sets it. Deleting the run deletes its comments.
 */
export const agentRunComments = sqliteTable(
  'agent_run_comments',
  {
    id: text('id').primaryKey(),
    runId: text('run_id')
      .notNull()
      .references(() => agentRuns.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    /** `old` or `new`, as in `RunCommentLine`. */
    fromSide: text('from_side', { enum: ['old', 'new'] }).notNull(),
    fromLine: integer('from_line').notNull(),
    toSide: text('to_side', { enum: ['old', 'new'] }).notNull(),
    toLine: integer('to_line').notNull(),
    /** Where `to` is among the file's diff lines, to list comments in order. */
    diffIndex: integer('diff_index').notNull(),
    quote: text('quote').notNull(),
    text: text('text').notNull(),
    createdAt: text('created_at').notNull(),
    sentAt: text('sent_at'),
  },
  (table) => [index('agent_run_comments_run').on(table.runId)],
);
