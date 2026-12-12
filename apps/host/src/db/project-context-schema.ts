import {
  integer,
  primaryKey,
  sqliteTable,
  text,
} from 'drizzle-orm/sqlite-core';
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
  /**
   * The user chose to use the repository's file only: the Instructions
   * page is not sent (#1074).
   */
  repositoryFileOnly: integer('repository_file_only', { mode: 'boolean' })
    .notNull()
    .default(false),
});

/**
 * Whether a project's chats follow a repository's own instruction files
 * (AGENTS.md, CLAUDE.md), once the user answered (#1074). A repository
 * with no row is asked about, and not followed meanwhile.
 */
export const projectRepositories = sqliteTable(
  'project_repositories',
  {
    projectId: text('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** The repository's top folder, as `RepositoryInstructions.root`. */
    root: text('root').notNull(),
    follow: integer('follow', { mode: 'boolean' }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.projectId, table.root] })],
);
