import {
  index,
  integer,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

// Browsing history and bookmarks live apart from schema.ts, which is at its
// size budget. drizzle.config.ts and `openDatabase` read every schema file.

/**
 * Pages the user's own browser tabs showed, one row per visit, per browser
 * profile. A reload or a return soon after merges into the latest visit.
 * Times are ISO instants.
 */
export const browserVisits = sqliteTable(
  'browser_visits',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    profile: text('profile').notNull(),
    url: text('url').notNull(),
    title: text('title').notNull().default(''),
    /** Title and address without case or accents, for search (`fold`). */
    searchText: text('search_text').notNull(),
    visitedAt: text('visited_at').notNull(),
  },
  (table) => [
    index('browser_visits_page').on(table.profile, table.url),
    index('browser_visits_time').on(table.profile, table.visitedAt),
    index('browser_visits_age').on(table.visitedAt),
  ],
);

/** Sites the user starred in the browser, one per address. */
export const bookmarks = sqliteTable(
  'bookmarks',
  {
    id: text('id').primaryKey(),
    url: text('url').notNull(),
    title: text('title').notNull(),
    /** Title and address without case or accents, for search (`fold`). */
    searchText: text('search_text').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (table) => [uniqueIndex('bookmarks_url').on(table.url)],
);
