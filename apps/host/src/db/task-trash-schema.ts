import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { projects } from './schema.ts';

// The task trash lives apart from schema.ts, which is at its size budget.
// drizzle.config.ts and `openDatabase` read every schema file.

/**
 * Deleted tasks, kept for the trash until restored or deleted for good. Each
 * row is one task the user deleted, with the tasks inside it: their rows,
 * descriptions, labels, custom field values, blocking links and time entries
 * as they were (`snapshot`, see `tasks/trash-snapshot.ts`). Keeping them out
 * of `tasks` means every list, search and agent treats them as missing
 * without asking.
 */
export const taskTrash = sqliteTable(
  'task_trash',
  {
    /** The deleted task's own id. */
    id: text('id').primaryKey(),
    number: integer('number').notNull(),
    title: text('title').notNull(),
    projectId: text('project_id').references(() => projects.id, {
      onDelete: 'set null',
    }),
    trashedAt: text('trashed_at').notNull(),
    /** How many tasks inside it went with it. */
    subtasks: integer('subtasks').notNull(),
    /** Every task id in it, so stars and recent items on them stay. */
    taskIds: text('task_ids', { mode: 'json' }).$type<string[]>().notNull(),
    snapshot: text('snapshot', { mode: 'json' }).$type<unknown>().notNull(),
  },
  (table) => [index('task_trash_trashed_at').on(table.trashedAt)],
);
