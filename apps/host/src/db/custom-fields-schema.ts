import {
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';
import { projects, tasks } from './schema.ts';

// Custom fields live apart from schema.ts, which is at its size budget.
// drizzle.config.ts and `openDatabase` read both files.

/**
 * Fields a project's tasks can fill in. A choice field keeps its choices as
 * JSON (`[{ id, name }]`, in order). Deleting the project deletes its fields.
 */
export const customFields = sqliteTable(
  'custom_fields',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    type: text('type', {
      enum: ['text', 'number', 'choice', 'date'],
    }).notNull(),
    choices: text('choices', { mode: 'json' })
      .$type<{ id: string; name: string }[]>()
      .notNull(),
    position: integer('position').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('custom_fields_project').on(table.projectId)],
);

/**
 * Each task's values for custom fields, as JSON (a string or a number). A
 * value goes when its task or field is deleted.
 */
export const taskFieldValues = sqliteTable(
  'task_field_values',
  {
    taskId: text('task_id')
      .notNull()
      .references(() => tasks.id, { onDelete: 'cascade' }),
    fieldId: text('field_id')
      .notNull()
      .references(() => customFields.id, { onDelete: 'cascade' }),
    value: text('value', { mode: 'json' }).$type<string | number>().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.taskId, table.fieldId] }),
    index('task_field_values_field').on(table.fieldId),
  ],
);
