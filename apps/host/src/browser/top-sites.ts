import {
  MAX_SITE_ICON_BYTES,
  MAX_SITE_ICONS,
  MAX_TOP_SITES,
  NEW_TAB_BOOKMARKS,
  SiteIconType,
  type NewTabSites,
  type SiteIcon,
} from '@ariadne/contracts';
import type { WorkspaceDb } from '../db/index.ts';
import { withSecureDelete } from '../db/secure-delete.ts';
import type { Bookmarks } from './bookmarks.ts';

/**
 * The site of a web address: its scheme and host, up to the first `/` after
 * `https://` or `http://`, such as `https://github.com`. Addresses history
 * keeps are normalized (`URL.href`), so their path always starts with `/`.
 * `SITE_SQL` is the same rule in SQL; keep the two alike.
 */
export function siteOf(url: string): string {
  const end = url.indexOf('/', 8);
  return end === -1 ? url : url.slice(0, end);
}

/** `siteOf` as an SQL expression over a column (`url` by default). */
export const siteSql = (column = 'url') =>
  `CASE WHEN instr(substr(${column}, 9), '/') = 0 THEN ${column}
   ELSE substr(${column}, 1, instr(substr(${column}, 9), '/') + 7) END`;

interface TopSiteRow {
  origin: string;
  url: string;
  title: string;
  visits: number;
}

interface IconRow {
  origin: string;
  type: string;
  data: Buffer;
}

/**
 * What a new tab shows: a profile's most visited sites, the ones the user
 * removed left out, with the icons their pages showed, and the newest
 * bookmarks.
 */
export class TopSites {
  readonly #db: WorkspaceDb;
  readonly #bookmarks: Bookmarks;
  readonly #now: () => Date;

  constructor(
    db: WorkspaceDb,
    bookmarks: Bookmarks,
    now: () => Date = () => new Date(),
  ) {
    this.#db = db;
    this.#bookmarks = bookmarks;
    this.#now = now;
  }

  /** The tiles, the newest bookmarks and how many sites were removed. */
  newTab(profile: string): NewTabSites {
    const sites = this.top(profile);
    const bookmarks = this.#bookmarks.matching('', NEW_TAB_BOOKMARKS);
    const icons = this.#icons([
      ...sites.map((site) => site.origin),
      ...bookmarks.map((bookmark) => siteOf(bookmark.url)),
    ]);
    const removed = this.#db.$client
      .prepare<[], { count: number }>(
        'SELECT COUNT(*) AS count FROM browser_hidden_sites',
      )
      .get()!.count;
    return {
      topSites: sites.map((site) => withIcon(site, icons.get(site.origin))),
      removed,
      bookmarks: bookmarks.map((bookmark) =>
        withIcon(bookmark, icons.get(siteOf(bookmark.url))),
      ),
    };
  }

  /**
   * A profile's most visited sites, without removed ones: each with its
   * page visited most (the latest of equals) and that page's latest title.
   * Visits count once per return (`VISIT_MERGE_MS`), so a site kept open
   * all day doesn't outrank one opened every morning.
   */
  top(profile: string): TopSiteRow[] {
    return this.#db.$client
      .prepare<[string, number], TopSiteRow>(
        `WITH pages AS (
           -- With one MAX and no other min or max, SQLite takes the bare
           -- title from the row with the latest visit: the page's latest title.
           SELECT ${siteSql()} AS origin, url, title,
             COUNT(*) AS visits, MAX(visited_at) AS latest
           FROM browser_visits WHERE profile = ? GROUP BY url
         ), ranked AS (
           SELECT origin, url, title,
             SUM(visits) OVER site AS total,
             MAX(latest) OVER site AS siteLatest,
             ROW_NUMBER() OVER (
               PARTITION BY origin ORDER BY visits DESC, latest DESC
             ) AS place
           FROM pages WINDOW site AS (PARTITION BY origin)
         )
         SELECT origin, url, title, total AS visits FROM ranked
         WHERE place = 1
           AND origin NOT IN (SELECT origin FROM browser_hidden_sites)
         ORDER BY total DESC, siteLatest DESC, origin LIMIT ?`,
      )
      .all(profile, MAX_TOP_SITES);
  }

  /** Takes the site of `url` off the tiles; false when it was off already. */
  remove(url: string): boolean {
    return (
      this.#db.$client
        .prepare(
          'INSERT OR IGNORE INTO browser_hidden_sites (origin, hidden_at) VALUES (?, ?)',
        )
        .run(siteOf(url), this.#now().toISOString()).changes > 0
    );
  }

  /** Identifies this removal so Undo leaves a later removal alone. */
  hiddenAt(url: string): string | undefined {
    return this.#db.$client
      .prepare<[string], { at: string }>(
        'SELECT hidden_at AS at FROM browser_hidden_sites WHERE origin = ?',
      )
      .get(siteOf(url))?.at;
  }

  /** Puts the sites of `urls`, or every removed site, back; returns how many. */
  restore(urls: readonly string[] | undefined): number {
    const sqlite = this.#db.$client;
    if (!urls) {
      return sqlite.prepare('DELETE FROM browser_hidden_sites').run().changes;
    }
    const sites = [...new Set(urls.map(siteOf))];
    if (sites.length === 0) return 0;
    return sqlite
      .prepare(
        `DELETE FROM browser_hidden_sites WHERE origin IN (${marks(sites)})`,
      )
      .run(...sites).changes;
  }

  /**
   * Keeps the icon a page of `url`'s site showed; false when it is not a
   * picture type kept, too large, or the same as the one kept.
   */
  recordIcon(url: string, icon: SiteIcon): boolean {
    const data = Buffer.from(icon.data, 'base64');
    if (data.length === 0 || data.length > MAX_SITE_ICON_BYTES) return false;
    const sqlite = this.#db.$client;
    const origin = siteOf(url);
    const changed = sqlite.transaction(() => {
      const { changes } = sqlite
        .prepare(
          `INSERT INTO browser_site_icons (origin, type, data, updated_at)
           VALUES (?, ?, ?, ?)
           ON CONFLICT (origin) DO UPDATE SET
             type = excluded.type, data = excluded.data,
             updated_at = excluded.updated_at
           WHERE type != excluded.type OR data != excluded.data`,
        )
        .run(origin, icon.type, data, this.#now().toISOString());
      if (changes > 0) {
        sqlite
          .prepare(
            `DELETE FROM browser_site_icons WHERE origin IN (
               SELECT origin FROM browser_site_icons
               ORDER BY updated_at DESC, origin LIMIT -1 OFFSET ?)`,
          )
          .run(MAX_SITE_ICONS);
      }
      return changes > 0;
    })();
    return changed;
  }

  /**
   * After history was cleared: forgets the icons of sites neither in
   * history nor bookmarked any more, and removed sites no longer in
   * history, zeroing them in the file, so nothing tells where the user went.
   */
  forgetUnvisited(): void {
    const sqlite = this.#db.$client;
    withSecureDelete(sqlite, () => {
      sqlite
        .prepare(
          `DELETE FROM browser_hidden_sites WHERE origin NOT IN (
             SELECT ${siteSql()} FROM browser_visits)`,
        )
        .run();
      sqlite
        .prepare(
          `DELETE FROM browser_site_icons WHERE origin NOT IN (
             SELECT ${siteSql()} FROM browser_visits
             UNION SELECT ${siteSql()} FROM bookmarks)`,
        )
        .run();
    });
    sqlite.pragma('wal_checkpoint(PASSIVE)');
  }

  /** The icons kept for `sites`, by site. */
  #icons(sites: readonly string[]): Map<string, SiteIcon> {
    const unique = [...new Set(sites)];
    const icons = new Map<string, SiteIcon>();
    if (unique.length === 0) return icons;
    const rows = this.#db.$client
      .prepare<string[], IconRow>(
        `SELECT origin, type, data FROM browser_site_icons
         WHERE origin IN (${marks(unique)})`,
      )
      .all(...unique);
    for (const row of rows) {
      const type = SiteIconType.safeParse(row.type);
      if (!type.success) continue;
      icons.set(row.origin, {
        type: type.data,
        data: row.data.toString('base64'),
      });
    }
    return icons;
  }
}

const marks = (values: readonly unknown[]) => values.map(() => '?').join(', ');

function withIcon<T extends object>(
  item: T,
  icon: SiteIcon | undefined,
): T & { icon?: SiteIcon } {
  return icon ? { ...item, icon } : item;
}
