import {
  hasSpan,
  MAX_BOOKMARKS,
  type Bookmark,
  type RpcMethodName,
  type SiteSuggestion,
} from '@ariadne/contracts';
import type { Connection, HostContext, HostFeature } from '../host-feature.ts';
import { Bookmarks } from './bookmarks.ts';
import { BrowserHistory, type VisitedSite } from './history.ts';
import { TopSites } from './top-sites.ts';

const DAY_MS = 24 * 60 * 60 * 1000;

type SiteMethod = Extract<
  RpcMethodName,
  `browserHistory.${string}` | `bookmarks.${string}`
>;

/** The browser's history and bookmarks, kept in the workspace. */
export function browserHistoryFeature({
  db,
  clients,
}: HostContext): HostFeature<SiteMethod> {
  const history = new BrowserHistory(db);
  const bookmarks = new Bookmarks(db);
  const topSites = new TopSites(db, bookmarks);
  /** When orphaned icons and removed sites were last forgotten (`forgetUnvisited`). */
  let forgotAt = 0;
  /** Tells the other connections the tiles changed; the asking one knows. */
  const tilesChanged = (origin: Connection | undefined) =>
    clients.broadcast(
      { type: 'event', event: 'topSites.changed', data: {} },
      (connection) => connection !== origin,
    );
  bookmarks.onChange((origin) =>
    clients.broadcast(
      { type: 'event', event: 'bookmarks.changed', data: {} },
      (connection) => connection !== origin,
    ),
  );
  return {
    handlers: {
      'browserHistory.record': (seen) => {
        const recorded = history.record(seen);
        // Visits age out as new ones come: once a day, so do their sites' icons.
        if (Date.now() - forgotAt > DAY_MS) {
          forgotAt = Date.now();
          topSites.forgetUnvisited();
        }
        return { recorded };
      },
      'browserHistory.list': ({ profile, query, limit }) =>
        history.list(profile, query, limit),
      'browserHistory.clear': ({ profile, range }) => {
        const removed = history.clear(profile, range);
        topSites.forgetUnvisited();
        // Every window, the asking one too: a new tab may show the sites cleared.
        clients.broadcast({
          type: 'event',
          event: 'topSites.changed',
          data: {},
        });
        return { removed };
      },
      'browserHistory.newTab': ({ profile, closedOrigins }) =>
        topSites.newTab(profile, closedOrigins),
      'browserHistory.removeTopSite': ({ url }, connection) => {
        const removed = topSites.remove(url);
        if (removed) tilesChanged(connection);
        return { removed };
      },
      'browserHistory.restoreTopSites': ({ urls }, connection) => {
        const restored = topSites.restore(urls);
        if (restored > 0) tilesChanged(connection);
        return { restored };
      },
      'browserHistory.recordIcon': ({ url, icon }) => ({
        recorded: topSites.recordIcon(url, icon),
      }),
      'browserHistory.suggest': ({ query, profile, limit, ...span }) =>
        suggestions(
          // No words and no span, no suggestions: not every bookmark.
          query.trim() || hasSpan(span)
            ? bookmarks.matching(query, limit, span)
            : [],
          // Bookmarked addresses may be among them: ask for enough.
          history.sites(query, profile, { limit: limit * 2, ...span }),
          limit,
        ),
      'bookmarks.list': ({ query }) => bookmarks.matching(query, MAX_BOOKMARKS),
      'bookmarks.add': ({ url, title }, connection) =>
        bookmarks.add(url, title, connection),
      'bookmarks.import': ({ bookmarks: found }) => bookmarks.import(found),
      'bookmarks.remove': ({ url }, connection) => ({
        removed: bookmarks.remove(url, connection),
      }),
    },
  };
}

/**
 * Bookmarks first, then pages from history that are not bookmarked, at
 * most `limit`. A bookmark visited before carries where and when.
 */
export function suggestions(
  marked: readonly Bookmark[],
  visited: readonly VisitedSite[],
  limit: number,
): SiteSuggestion[] {
  const byUrl = new Map(visited.map((site) => [site.url, site]));
  const fromBookmarks = marked.map((bookmark): SiteSuggestion => {
    const site = byUrl.get(bookmark.url);
    return {
      url: bookmark.url,
      title: bookmark.title,
      bookmarked: true,
      ...(site ? { profile: site.profile, visitedAt: site.visitedAt } : {}),
    };
  });
  const bookmarked = new Set(marked.map((bookmark) => bookmark.url));
  const fromHistory = visited
    .filter((site) => !bookmarked.has(site.url))
    .map((site): SiteSuggestion => ({ ...site, bookmarked: false }));
  return [...fromBookmarks, ...fromHistory].slice(0, limit);
}
