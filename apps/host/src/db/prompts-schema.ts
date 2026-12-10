import { index, sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { projects } from './schema.ts';

// Saved prompts live apart from schema.ts, which is at its size budget.
// drizzle.config.ts and `openDatabase` read every schema file.

/**
 * Prompts kept under a name to start runs with. Deleting the project deletes
 * its prompts; a null `projectId` offers the prompt in every project.
 */
export const savedPrompts = sqliteTable(
  'saved_prompts',
  {
    id: text('id').primaryKey(),
    projectId: text('project_id').references(() => projects.id, {
      onDelete: 'cascade',
    }),
    name: text('name').notNull(),
    prompt: text('prompt').notNull(),
    createdAt: text('created_at').notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('saved_prompts_project').on(table.projectId)],
);
