import { z } from 'zod';
import { MAX_CLIP_TITLE } from './clips.ts';
import { WebUrl } from './links.ts';
import { BrowserProfileId } from './browser-profile.ts';
import { NoParams } from './no-params.ts';
import { SearchSpan } from './search-scope.ts';

/**
 * Browsing history and bookmarks. The desktop app records each page the
 * user's own tabs show (agents' tabs are never recorded), per browser
 * profile; bookmarks are the user's, whatever profile they browse in.
 */

/** A page title as kept; pages choose their own, so longer ones are cut. */
const PageTitle = z
  .string()
  .transform((title) => title.slice(0, MAX_CLIP_TITLE));

/** Longest address history and bookmarks keep (`WebUrl`'s limit). */
export const MAX_SITE_URL = 2048;

/** Longest text a history or bookmark search looks for. */
export const MAX_SITE_QUERY = 200;

/** How long history keeps a visit, in days. */
export const HISTORY_DAYS = 90;
/** Most visits history keeps; the oldest go first. */
export const MAX_VISITS = 20_000;
/** Most bookmarks one workspace keeps. */
export const MAX_BOOKMARKS = 2_000;
/** Most rows one history or suggestion list returns. */
export const MAX_SITE_ROWS = 200;

/** One visit to a page, newest last seen time first in lists. */
export const BrowserVisit = z.object({
  id: z.number().int(),
  profile: BrowserProfileId,
  url: WebUrl,
  /** The page's title; empty when it never gave one. */
  title: z.string(),
  visitedAt: z.iso.datetime(),
});
export type BrowserVisit = z.infer<typeof BrowserVisit>;

export const Bookmark = z.object({
  id: z.uuid(),
  url: WebUrl,
  title: z.string(),
  createdAt: z.iso.datetime(),
});
export type Bookmark = z.infer<typeof Bookmark>;

/**
 * A bookmark read from another browser: when it was added there, if the
 * file said, becomes its added time here.
 */
export const ImportedBookmark = z.object({
  url: WebUrl,
  title: PageTitle,
  addedAt: z.iso.datetime().optional(),
});
export type ImportedBookmark = z.input<typeof ImportedBookmark>;

/**
 * What an import did: bookmarks added, ones whose address was bookmarked
 * already, and ones left out because the workspace was full.
 */
export const BookmarkImport = z.object({
  added: z.number().int().min(0),
  existing: z.number().int().min(0),
  overLimit: z.number().int().min(0),
});
export type BookmarkImport = z.infer<typeof BookmarkImport>;

/**
 * A site that matches what was typed: a bookmark, a page in history, or
 * both. `profile` is where it was last visited, for opening it there.
 */
export const SiteSuggestion = z.object({
  url: WebUrl,
  title: z.string(),
  bookmarked: z.boolean(),
  profile: BrowserProfileId.optional(),
  /** When it was last visited, if it is in history. */
  visitedAt: z.iso.datetime().optional(),
});
export type SiteSuggestion = z.infer<typeof SiteSuggestion>;

/** How much history to clear: what was visited in the last hour, day, or all of it. */
export const HistoryRange = z.enum(['hour', 'day', 'all']);
export type HistoryRange = z.infer<typeof HistoryRange>;

const Query = z
  .string()
  .max(MAX_SITE_QUERY * 4)
  .transform((text) => text.slice(0, MAX_SITE_QUERY));
const Limit = z.number().int().min(1).max(MAX_SITE_ROWS);

export const BrowserHistoryMethods = {
  /**
   * The desktop app tells what one of the user's tabs shows. `navigated`
   * for a new page (a visit); otherwise only the title changed, which
   * renames the latest visit and never adds one.
   */
  'browserHistory.record': {
    params: z.object({
      profile: BrowserProfileId,
      url: WebUrl,
      title: PageTitle,
      navigated: z.boolean(),
    }),
    result: z.object({ recorded: z.boolean() }),
  },
  /** A profile's visits, newest first, those matching `query` if given. */
  'browserHistory.list': {
    params: z.object({
      profile: BrowserProfileId,
      query: Query.default(''),
      limit: Limit.default(MAX_SITE_ROWS),
    }),
    result: z.array(BrowserVisit),
  },
  /** Forgets a profile's visits from the last hour or day, or all of them. */
  'browserHistory.clear': {
    params: z.object({ profile: BrowserProfileId, range: HistoryRange }),
    result: z.object({ removed: z.number().int() }),
  },
  /**
   * Bookmarks, then pages in history, whose address or title has every
   * word typed, one row per address. `profile` keeps history to one profile.
   * `after` and `before` keep to visits, and bookmarks made, in that span;
   * with a span and no words, the latest visits and bookmarks in it.
   */
  'browserHistory.suggest': {
    params: SearchSpan.extend({
      query: Query,
      profile: BrowserProfileId.optional(),
      limit: Limit.default(8),
    }),
    result: z.array(SiteSuggestion),
  },
  /** Every bookmark, or those matching `query`, the newest first. */
  'bookmarks.list': {
    params: z
      .object({ query: Query.default('') })
      .or(NoParams)
      .transform((params) => ({ query: params?.query ?? '' })),
    result: z.array(Bookmark),
  },
  /** Bookmarks a page; one already bookmarked takes the new title. */
  'bookmarks.add': {
    params: z.object({ url: WebUrl, title: PageTitle }),
    result: Bookmark,
  },
  /**
   * Adds bookmarks read from another browser, in their order. An address
   * already bookmarked keeps its bookmark and title; the same address twice
   * is added once.
   */
  'bookmarks.import': {
    params: z.object({
      bookmarks: z.array(ImportedBookmark).max(MAX_BOOKMARKS),
    }),
    result: BookmarkImport,
  },
  /** Removes the bookmark for an address, if there is one. */
  'bookmarks.remove': {
    params: z.object({ url: WebUrl }),
    result: z.object({ removed: z.boolean() }),
  },
} as const;

/** Events the host pushes about bookmarks. */
export const BookmarkEvents = [
  /** A bookmark was added, renamed or removed. */
  z.object({
    type: z.literal('event'),
    event: z.literal('bookmarks.changed'),
    data: z.object({}),
  }),
] as const;
