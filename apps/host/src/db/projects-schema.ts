import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/*
 * The projects table. `schema.ts` exports it with the rest; the chat's
 * tables (`chat-schema.ts`) point at it from here, since `schema.ts` exports
 * those too.
 */

/** Games and products that group pages and tasks. */
export const projects = sqliteTable('projects', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  icon: text('icon').notNull().default(''),
  /** The rail tile's colour (`LabelColor`); null for one from the name. */
  color: text('color'),
  pinned: integer('pinned', { mode: 'boolean' }).notNull().default(false),
  position: integer('position').notNull(),
  /** The AI panel's and chat's starting provider and model; null for none. */
  aiProvider: text('ai_provider'),
  aiModel: text('ai_model'),
  /** Its identity (`identities`); null for the default one. */
  identityId: text('identity_id'),
  /** Whether its runs may go to the cloud (`Project.cloudRuns`). */
  cloudRuns: integer('cloud_runs', { mode: 'boolean' })
    .notNull()
    .default(false),
  /** Whether its Codex runs may go to Codex Cloud (`Project.codexCloudRuns`). */
  codexCloudRuns: integer('codex_cloud_runs', { mode: 'boolean' })
    .notNull()
    .default(false),
  /**
   * When it was archived (`Project.archivedAt`): out of the rail, project
   * lists and search, its pages and tasks kept. Null while in use.
   */
  archivedAt: text('archived_at'),
  createdAt: text('created_at').notNull(),
  updatedAt: text('updated_at').notNull(),
});
