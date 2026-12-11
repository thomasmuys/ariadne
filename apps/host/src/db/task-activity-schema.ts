import { TASK_ACTIVITY_KINDS } from '@ariadne/contracts';
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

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
  (table) => [index('task_activity_task').on(table.taskId, table.id)],
);
