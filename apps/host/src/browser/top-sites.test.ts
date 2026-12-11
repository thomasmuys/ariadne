import { MAX_SITE_ICON_BYTES } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { Bookmarks } from './bookmarks.ts';
import { BrowserHistory } from './history.ts';
import { siteOf, siteSql, TopSites } from './top-sites.ts';

let opened: OpenedDatabase;
let time: Date;
let history: BrowserHistory;
let bookmarks: Bookmarks;
let sites: TopSites;

const HOUR = 60 * 60_000;
const later = (hours: number) => {
  time = new Date(time.getTime() + hours * HOUR);
};

beforeEach(() => {
  opened = openDatabase(':memory:');
  time = new Date('2026-12-11T10:00:00.000Z');
  history = new BrowserHistory(opened.db, () => time);
  bookmarks = new Bookmarks(opened.db, () => time);
  sites = new TopSites(opened.db, bookmarks, () => time);
});

afterEach(() => opened.close());

/** Visits `url` `times` times, an hour apart, so each counts. */
function visit(url: string, times = 1, title = '', profile = 'personal') {
  for (let i = 0; i < times; i++) {
    history.record({ profile, url, title, navigated: true });
    later(1);
  }
}

const png = (byte = 1) => ({
  type: 'image/png' as const,
  data: Buffer.from([137, 80, 78, 71, byte]).toString('base64'),
});

const tiles = (profile = 'personal') =>
  sites.newTab(profile).topSites.map(({ origin, url, visits }) => ({
    origin,
    url,
    visits,
  }));

describe('siteOf', () => {
  const urls = [
    'https://github.com/',
    'https://github.com/thomasmuys/ariadne?tab=readme#top',
    'http://a/x',
    'http://localhost:8080/path/',
    'https://www.example.co.uk/a/b/c',
  ];

  it('is the scheme and host of an address, as URL.origin has it', () => {
    for (const url of urls) expect(siteOf(url)).toBe(new URL(url).origin);
  });

  it('gives the same in SQL', () => {
    for (const url of urls) {
      const row = opened.db.$client
        .prepare<[string], { site: string }>(
          `WITH given(url) AS (SELECT ?) SELECT ${siteSql()} AS site FROM given`,
        )
        .get(url)!;
      expect(row.site).toBe(siteOf(url));
    }
  });
});

describe('TopSites', () => {
  it('lists the most visited sites, each opening its most visited page', () => {
    visit('https://github.com/a', 2);
    visit('https://github.com/b', 3, 'B repo');
    visit('https://news.example/', 4);
    visit('https://rare.example/');

    expect(tiles()).toEqual([
      { origin: 'https://github.com', url: 'https://github.com/b', visits: 5 },
      {
        origin: 'https://news.example',
        url: 'https://news.example/',
        visits: 4,
      },
      {
        origin: 'https://rare.example',
        url: 'https://rare.example/',
        visits: 1,
      },
    ]);
    expect(sites.newTab('personal').topSites[0]?.title).toBe('B repo');
  });

  it('keeps to the profile asked for and to eight sites', () => {
    visit('https://work.example/', 1, '', 'work');
    for (let i = 0; i < 10; i++) visit(`https://site${i}.example/`, 10 - i);

    const shown = tiles();
    expect(shown).toHaveLength(8);
    expect(shown[0]?.origin).toBe('https://site0.example');
    expect(shown.some((tile) => tile.origin.includes('work'))).toBe(false);
    expect(tiles('work').map((tile) => tile.origin)).toEqual([
      'https://work.example',
    ]);
  });

  it('puts the latest first among sites visited as often', () => {
    visit('https://older.example/');
    visit('https://newer.example/');

    expect(tiles().map((tile) => tile.origin)).toEqual([
      'https://newer.example',
      'https://older.example',
    ]);
  });

  it('leaves out a removed site in every profile until it is put back', () => {
    visit('https://github.com/', 3);
    visit('https://github.com/', 1, '', 'work');
    visit('https://news.example/');

    expect(sites.remove('https://github.com/some/page')).toBe(true);
    expect(sites.remove('https://github.com/')).toBe(false);
    expect(tiles().map((tile) => tile.origin)).toEqual([
      'https://news.example',
    ]);
    expect(tiles('work')).toEqual([]);
    expect(sites.newTab('personal').removed).toBe(1);

    expect(sites.restore(['https://github.com/x'])).toBe(1);
    expect(tiles()[0]?.origin).toBe('https://github.com');
    expect(sites.newTab('personal').removed).toBe(0);
  });

  it('puts every removed site back', () => {
    visit('https://a.example/');
    visit('https://b.example/');
    sites.remove('https://a.example/');
    sites.remove('https://b.example/');

    expect(sites.restore(undefined)).toBe(2);
    expect(tiles()).toHaveLength(2);
    expect(sites.restore([])).toBe(0);
  });

  it('shows the newest bookmarks with the icons of their sites', () => {
    bookmarks.add('https://docs.example/guide', 'Guide');
    later(1);
    bookmarks.add('https://github.com/x', 'X');
    sites.recordIcon('https://github.com/anything', png());

    const { bookmarks: listed } = sites.newTab('personal');
    expect(listed.map((bookmark) => bookmark.title)).toEqual(['X', 'Guide']);
    expect(listed[0]?.icon).toEqual(png());
    expect(listed[1]?.icon).toBeUndefined();
  });

  it('keeps one icon per site, the latest a page showed', () => {
    visit('https://github.com/');
    expect(sites.recordIcon('https://github.com/a', png(1))).toBe(true);
    expect(sites.recordIcon('https://github.com/b', png(1))).toBe(false);
    expect(sites.recordIcon('https://github.com/b', png(2))).toBe(true);

    expect(sites.newTab('personal').topSites[0]?.icon).toEqual(png(2));
  });

  it('refuses an icon larger than it keeps', () => {
    const data = Buffer.alloc(MAX_SITE_ICON_BYTES + 1).toString('base64');
    expect(
      sites.recordIcon('https://big.example/', { type: 'image/png', data }),
    ).toBe(false);
  });

  it('forgets icons and removed sites of places no longer in history', () => {
    visit('https://kept.example/');
    visit('https://marked.example/');
    visit('https://gone.example/');
    bookmarks.add('https://marked.example/', 'Marked');
    for (const site of ['kept', 'marked', 'gone']) {
      sites.recordIcon(`https://${site}.example/`, png());
    }
    sites.remove('https://gone.example/');
    // Only the latest visit (kept) stays after clearing the last two hours.
    history.clear('personal', 'day');
    visit('https://kept.example/');

    sites.forgetUnvisited();

    const icons = opened.db.$client
      .prepare<[], { origin: string }>(
        'SELECT origin FROM browser_site_icons ORDER BY origin',
      )
      .all()
      .map((row) => row.origin);
    expect(icons).toEqual(['https://kept.example', 'https://marked.example']);
    expect(sites.newTab('personal').removed).toBe(0);
  });
});
