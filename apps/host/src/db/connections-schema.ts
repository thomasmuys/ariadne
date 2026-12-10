import { sqliteTable, text } from 'drizzle-orm/sqlite-core';

// Connections live apart from schema.ts, which is near its size budget.
// drizzle.config.ts and `openDatabase` read every schema file.

/**
 * Connections the user added (`AddedConnection`): a tool, a name and the
 * sign-in folder the tool keeps its login in. Ariadne keeps no token here:
 * only names and paths, so a backup carries no sign-in. A folder Ariadne
 * made (`own`) is kept as no path at all, and found in the data folder
 * (`connections/<id>`), so a restore on another computer points at its own.
 */
export const aiConnections = sqliteTable('ai_connections', {
  id: text('id').primaryKey(),
  /** One of `FolderHarness`. */
  harness: text('harness', { enum: ['claude', 'codex', 'gemini'] }).notNull(),
  name: text('name').notNull(),
  /** The folder the user pointed at; null for one Ariadne made. */
  folder: text('folder'),
  createdAt: text('created_at').notNull(),
});
