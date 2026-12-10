import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import type { SavedViewSettings } from '@ariadne/contracts';
import { projects } from './schema.ts';

// Saved views live apart from schema.ts, which is at its size budget.
// drizzle.config.ts and `openDatabase` read every schema file.

/**
 * Named task view settings (layout, filters, sort, columns) as JSON, per
 * project or, with no project, for all tasks. Deleting the project deletes
 * its views.
 */
export const savedViews = sqliteTable(
  'saved_views',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').references(() => projects.id, {
      onDelete: 'cascade',
    }),
    name: text('name').notNull(),
    settings: text('settings', { mode: 'json' })
      .$type<SavedViewSettings>()
      .notNull(),
    position: integer('position').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [index('saved_views_project').on(table.projectId)],
);
