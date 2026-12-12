import { z } from 'zod';
import { Bookmark } from './browser-history.ts';
import { BrowserProfileId } from './browser-profile.ts';
import { WebUrl } from './links.ts';

/**
 * What a new browser tab shows: the sites a profile visits most, as tiles
 * with their icons, the newest bookmarks, and (from the window itself) the
 * tabs closed lately. Tiles are per site (its origin, such as
 * `https://github.com`); a removed site stays off them until restored.
 */

/** Most sites a new tab shows as tiles. */
export const MAX_TOP_SITES = 8;
/** Most bookmarks a new tab lists; the Bookmarks list has the rest. */
export const NEW_TAB_BOOKMARKS = 8;
/** Most recently closed tabs a new tab lists. */
export const NEW_TAB_CLOSED = 8;
/** Largest site icon kept, in bytes: a new tab sends up to 24 of them each time. */
export const MAX_SITE_ICON_BYTES = 16 * 1024;
/** Most site icons the workspace keeps; the ones updated longest ago go first. */
export const MAX_SITE_ICONS = 2_000;

/** Picture types a site icon may have; anything else is not kept. */
export const SiteIconType = z.enum([
  'image/png',
  'image/x-icon',
  'image/vnd.microsoft.icon',
  'image/svg+xml',
  'image/jpeg',
  'image/gif',
  'image/webp',
]);
export type SiteIconType = z.infer<typeof SiteIconType>;

/** A site's icon (its favicon), as base64. */
export const SiteIcon = z.object({
  type: SiteIconType,
  data: z
    .base64()
    .min(1)
    .max(Math.ceil(MAX_SITE_ICON_BYTES / 3) * 4),
});
export type SiteIcon = z.infer<typeof SiteIcon>;

/** One tile: a site, the page of it visited most, and how often. */
export const TopSite = z.object({
  /** The site, such as `https://github.com`; what removing a tile hides. */
  origin: z.string(),
  /** The site's page visited most, which the tile opens. */
  url: WebUrl,
  /** That page's latest title; empty when it never gave one. */
  title: z.string(),
  visits: z.number().int().min(1),
  icon: SiteIcon.optional(),
});
export type TopSite = z.infer<typeof TopSite>;

/** A bookmark as a new tab lists it, with its site's icon when known. */
export const NewTabBookmark = Bookmark.extend({ icon: SiteIcon.optional() });
export type NewTabBookmark = z.infer<typeof NewTabBookmark>;

/** What a new tab shows of history and bookmarks. */
export const NewTabSites = z.object({
  topSites: z.array(TopSite).max(MAX_TOP_SITES),
  /** How many sites were removed from the tiles, to offer restoring them. */
  removed: z.number().int().min(0),
  bookmarks: z.array(NewTabBookmark).max(NEW_TAB_BOOKMARKS),
  /** Known icons by origin for the window's recently closed tabs. */
  closedIcons: z.record(WebUrl, SiteIcon).optional(),
});
export type NewTabSites = z.infer<typeof NewTabSites>;

export const TopSiteMethods = {
  /** A profile's top sites, the newest bookmarks, and how many sites were removed. */
  'browserHistory.newTab': {
    params: z.object({
      profile: BrowserProfileId,
      closedOrigins: z.array(WebUrl).max(NEW_TAB_CLOSED).optional(),
    }),
    result: NewTabSites,
  },
  /** Takes the site of `url` off the tiles, in every profile, until restored. */
  'browserHistory.removeTopSite': {
    params: z.object({ url: WebUrl }),
    result: z.object({ removed: z.boolean() }),
  },
  /**
   * Puts removed sites back on the tiles: the sites of `urls` (an undo),
   * or every removed one.
   */
  'browserHistory.restoreTopSites': {
    params: z.object({ urls: z.array(WebUrl).max(MAX_TOP_SITES).optional() }),
    result: z.object({ restored: z.number().int().min(0) }),
  },
  /**
   * The desktop app keeps the icon a page of one of the user's tabs showed,
   * for the page's site.
   */
  'browserHistory.recordIcon': {
    params: z.object({ url: WebUrl, icon: SiteIcon }),
    result: z.object({ recorded: z.boolean() }),
  },
} as const;

/** Events the host pushes about the tiles. */
export const TopSiteEvents = [
  /** A site was removed from the tiles or put back. */
  z.object({
    type: z.literal('event'),
    event: z.literal('topSites.changed'),
    data: z.object({}),
  }),
] as const;
