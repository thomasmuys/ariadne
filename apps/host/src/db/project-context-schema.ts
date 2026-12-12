import { sqliteTable, text } from 'drizzle-orm/sqlite-core';
import { projects } from './projects-schema.ts';
import { pages } from './schema.ts';

// Apart from schema.ts, which is near its size budget. drizzle.config.ts
// and `openDatabase` read every schema file.

/**
 * What a project gives its chats and agent runs (epic #896), one row per
 * project that has any. For now the page its instructions are on; memory,
 * the shared folder and per-repository settings join it as they are built.
 */
export const projectContext = sqliteTable('project_context', {
  projectId: text('project_id')
    .primaryKey()
    .references(() => projects.id, { onDelete: 'cascade' }),
  /**
   * Its Instructions page. It may be in the trash: the instructions are
   * then gone until it comes back or a new page is made.
   */
  instructionsPageId: text('instructions_page_id').references(() => pages.id, {
    onDelete: 'set null',
  }),
});
