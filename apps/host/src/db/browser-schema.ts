import {
  blob,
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

/**
 * Sites the user took off a new tab's tiles, by origin (`https://github.com`),
 * in every profile, until put back.
 */
export const browserHiddenSites = sqliteTable('browser_hidden_sites', {
  origin: text('origin').primaryKey(),
  hiddenAt: text('hidden_at').notNull(),
});

/**
 * The icon (favicon) each site's pages last showed in the user's own tabs,
 * by origin, for a new tab's tiles. Forgotten when history is cleared, and
 * within a day of the site leaving history or bookmarks.
 */
export const browserSiteIcons = sqliteTable(
  'browser_site_icons',
  {
    origin: text('origin').primaryKey(),
    /** The picture's type, one of `SiteIconType`. */
    type: text('type').notNull(),
    data: blob('data', { mode: 'buffer' }).notNull(),
    updatedAt: text('updated_at').notNull(),
  },
  (table) => [index('browser_site_icons_age').on(table.updatedAt)],
);
