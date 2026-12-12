import { Bookmark } from '@ariadne/contracts';
import { z } from 'zod';
import type { BrowserSites } from '../browser/history-rpc.ts';
import { siteOf } from '../browser/top-sites.ts';
import type { NewChange } from './changes.ts';
import { field } from './tools.ts';

export const BROWSER_UNDO = [
  z.object({ kind: z.literal('bookmark-removed'), bookmark: Bookmark }),
  z.object({ kind: z.literal('top-site-hidden'), hiddenAt: z.iso.datetime() }),
] as const;

type Watcher = (
  stores: { browserSites?: BrowserSites | undefined },
  args: unknown,
) => () => NewChange | undefined;

/** Only record changes this call actually made, never a repeated hide or removal. */
export const BROWSER_WATCHERS: Record<string, Watcher | undefined> = {
  remove_bookmark: ({ browserSites }, args) => {
    const bookmarks = browserSites?.bookmarks;
    const bookmark = bookmarks?.find(field(args, 'id') ?? '');
    return () => {
      if (!bookmark || bookmarks?.find(bookmark.id)) return undefined;
      return {
        ref: {
          kind: 'web',
          id: bookmark.url,
          title: bookmark.title || siteOf(bookmark.url).slice(0, 600),
        },
        summary: 'Removed bookmark',
        undo: { kind: 'bookmark-removed', bookmark },
      };
    };
  },
  hide_top_site: ({ browserSites }, args) => {
    const site = siteOf(field(args, 'site') ?? '');
    const before = browserSites?.topSites.hiddenAt(site);
    return () => {
      const hiddenAt = browserSites?.topSites.hiddenAt(site);
      if (before || !hiddenAt) return undefined;
      return {
        ref: { kind: 'web', id: site, title: site.slice(0, 600) },
        summary: 'Hid from Top sites',
        undo: { kind: 'top-site-hidden', hiddenAt },
      };
    };
  },
};
