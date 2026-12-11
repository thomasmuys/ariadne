import { sqliteTable, text } from 'drizzle-orm/sqlite-core';

// Identities live apart from schema.ts, which is near its size budget.
// drizzle.config.ts and `openDatabase` read every schema file.

/**
 * Identities (`Identity`): who Ariadne works as in a project, and the
 * connection it uses for each tool that can have several. Names and
 * connection ids only, never a token. Which one is the default is kept in
 * `workspace_meta` (`identities.default`).
 */
export const identities = sqliteTable('identities', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  /** A connection of each tool (`ConnectionId`): its own, or an added one. */
  claude: text('claude').notNull(),
  codex: text('codex').notNull(),
  gemini: text('gemini').notNull(),
  createdAt: text('created_at').notNull(),
});
