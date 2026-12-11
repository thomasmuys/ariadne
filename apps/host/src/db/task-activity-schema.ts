import { TASK_ACTIVITY_KINDS } from '@ariadne/contracts';
import {
  blob,
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

// drizzle.config.ts and `openDatabase` read every schema file.

/**
 * What happened to each task: one row per action and task (see
 * `tasks/activity/`). No foreign key to `tasks`: a task in the trash is out
 * of that table, and its activity must still be there when it comes back.
 * Deleting a task for good deletes its rows.
 */
export const taskActivity = sqliteTable(
  'task_activity',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    taskId: text('task_id').notNull(),
    at: text('at').notNull(),
    /** A `TaskActor`, as JSON. */
    actor: text('actor', { mode: 'json' }).$type<unknown>().notNull(),
    kind: text('kind', { enum: TASK_ACTIVITY_KINDS }).notNull(),
    /** `TaskActivityChange`s, as JSON. */
    changes: text('changes', { mode: 'json' }).$type<unknown>().notNull(),
    /** For a repeating task's next copy, an `ActivityTaskRef`, as JSON. */
    repeatOf: text('repeat_of', { mode: 'json' }).$type<unknown>(),
  },
  (table) => [
    index('task_activity_task').on(table.taskId, table.id),
    // A project's Activity reads the newest entries first.
    index('task_activity_at').on(table.at),
  ],
);

/**
 * Comments on tasks, each one the words of a `commented` entry of
 * `task_activity`, which says who wrote it and when. Deleting the entry
 * (the task deleted for good) deletes the comment. Triggers list the task
 * in `task_search_stale` when its comments change, so search reads them.
 */
export const taskComments = sqliteTable(
  'task_comments',
  {
    id: text('id').primaryKey(),
    taskId: text('task_id').notNull(),
    entryId: integer('entry_id')
      .notNull()
      .references(() => taskActivity.id, { onDelete: 'cascade' }),
    /** Its words as a Yjs state; null once deleted. */
    state: blob('state', { mode: 'buffer' }),
    editedAt: text('edited_at'),
    deletedAt: text('deleted_at'),
  },
  (table) => [
    uniqueIndex('task_comments_entry').on(table.entryId),
    index('task_comments_task').on(table.taskId),
  ],
);
