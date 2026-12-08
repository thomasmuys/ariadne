import { sqliteTable, text } from 'drizzle-orm/sqlite-core';

/** Small key/value facts about the workspace itself, such as when it was created. */
export const workspaceMeta = sqliteTable('workspace_meta', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
});
