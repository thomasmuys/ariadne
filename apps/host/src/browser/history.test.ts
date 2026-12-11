import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { HISTORY_DAYS, MAX_VISITS } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { BrowserHistory } from './history.ts';

let opened: OpenedDatabase;
let time: Date;
let history: BrowserHistory;

const MINUTE = 60_000;
const later = (minutes: number) => {
  time = new Date(time.getTime() + minutes * MINUTE);
};

beforeEach(() => {
  opened = openDatabase(':memory:');
  time = new Date('2026-12-09T10:00:00.000Z');
  history = new BrowserHistory(opened.db, () => time);
});

afterEach(() => opened.close());

const visit = (url: string, title = '', profile = 'personal') =>
  history.record({ profile, url, title, navigated: true });
const titled = (url: string, title: string, profile = 'personal') =>
  history.record({ profile, url, title, navigated: false });

describe('BrowserHistory', () => {
  it('keeps one visit per page load, with the title the page gives after', () => {
    visit('https://example.com/');
    expect(titled('https://example.com/', 'Example')).toBe(true);
    later(60);
    visit('https://godotengine.org/');
    titled('https://godotengine.org/', 'Godot Engine');

    expect(history.list('personal', '', 50)).toEqual([
      {
        id: expect.any(Number),
        profile: 'personal',
        url: 'https://godotengine.org/',
        title: 'Godot Engine',
        visitedAt: '2026-12-09T11:00:00.000Z',
      },
      {
        id: expect.any(Number),
        profile: 'personal',
        url: 'https://example.com/',
        title: 'Example',
        visitedAt: '2026-12-09T10:00:00.000Z',
      },
    ]);
  });

  it('merges a reload or a quick return into the latest visit', () => {
    visit('https://example.com/', 'Example');
    later(10);
    visit('https://example.com/');
    expect(history.list('personal', '', 50)).toMatchObject([
      { title: 'Example', visitedAt: '2026-12-09T10:10:00.000Z' },
    ]);
    later(45);
    visit('https://example.com/');
    // A new visit keeps the title until the page gives it again.
    expect(history.list('personal', '', 50)).toMatchObject([
      { title: 'Example', visitedAt: '2026-12-09T10:55:00.000Z' },
      { title: 'Example', visitedAt: '2026-12-09T10:10:00.000Z' },
    ]);
  });

  it('never adds a visit for a title change alone', () => {
    expect(titled('https://example.com/', 'Example')).toBe(false);
    visit('https://example.com/', 'Example');
    expect(titled('https://example.com/', 'Example')).toBe(false);
    later(40);
    // A tab left open for long renames nothing: its visit is over.
    expect(titled('https://example.com/', '(1) Example')).toBe(false);
    expect(history.list('personal', '', 50)).toMatchObject([
      { title: 'Example' },
    ]);
  });

  it('keeps each profile apart', () => {
    visit('https://mail.example.com/', 'Work mail', 'p-work');
    visit('https://example.com/', 'Example');
    expect(history.list('p-work', '', 50)).toMatchObject([
      { url: 'https://mail.example.com/' },
    ]);
    expect(history.sites('mail', 'personal', { limit: 10 })).toEqual([]);
    expect(history.sites('mail', undefined, { limit: 10 })).toMatchObject([
      { url: 'https://mail.example.com/', profile: 'p-work' },
    ]);
  });

  it('finds pages by every word, in the title or address, ignoring case and accents', () => {
    visit('https://fr.example.com/elan', 'Élan vital');
    visit('https://example.com/docs', 'Godot Docs');
    expect(history.list('personal', 'ELAN fr.', 50)).toMatchObject([
      { title: 'Élan vital' },
    ]);
    expect(history.list('personal', 'godot élan', 50)).toEqual([]);
    expect(history.sites('docs', undefined, { limit: 10 })).toMatchObject([
      { url: 'https://example.com/docs' },
    ]);
    // Text that means something in SQL is just text here.
    expect(history.list('personal', "%' OR 1=1 --", 50)).toEqual([]);
  });

  it('lists a page once, the most visited first, with its latest title', () => {
    visit('https://a.example/', 'Once');
    for (const title of ['Twice', 'Twice again']) {
      later(60);
      visit('https://b.example/', title);
    }
    expect(history.sites('example', undefined, { limit: 10 })).toEqual([
      {
        url: 'https://b.example/',
        title: 'Twice again',
        profile: 'personal',
        visitedAt: '2026-12-09T12:00:00.000Z',
      },
      {
        url: 'https://a.example/',
        title: 'Once',
        profile: 'personal',
        visitedAt: '2026-12-09T10:00:00.000Z',
      },
    ]);
    expect(history.sites('  ', undefined, { limit: 10 })).toEqual([]);
  });

  it('keeps to visits in a span, and lists the latest for a span alone', () => {
    visit('https://a.example/', 'Early');
    later(60);
    visit('https://b.example/', 'Late');
    // 10:00 and 11:00 on 9 December.
    const eleven = { after: '2026-12-09T11:00:00.000Z' };
    expect(
      history.sites('example', undefined, { limit: 10, ...eleven }),
    ).toMatchObject([{ title: 'Late' }]);
    expect(
      history.sites('example', undefined, {
        limit: 10,
        before: '2026-12-09T11:00:00.000Z',
      }),
    ).toMatchObject([{ title: 'Early' }]);
    expect(
      history.sites('', undefined, {
        limit: 10,
        after: '2026-12-09T00:00:00.000Z',
      }),
    ).toMatchObject([{ title: 'Late' }, { title: 'Early' }]);
  });

  it('clears the last hour, the last day or everything, in one profile', () => {
    visit('https://old.example/');
    later(23 * 60);
    visit('https://yesterday.example/');
    later(70);
    visit('https://now.example/');
    visit('https://work.example/', '', 'p-work');

    expect(history.clear('personal', 'hour')).toBe(1);
    expect(history.list('personal', '', 50).map((v) => v.url)).toEqual([
      'https://yesterday.example/',
      'https://old.example/',
    ]);
    expect(history.clear('personal', 'day')).toBe(1);
    expect(history.clear('personal', 'all')).toBe(1);
    expect(history.list('personal', '', 50)).toEqual([]);
    expect(history.list('p-work', '', 50)).toHaveLength(1);
  });

  it('leaves no copy of cleared visits in the file', () => {
    const folder = mkdtempSync(join(tmpdir(), 'history-'));
    const file = join(folder, 'workspace.sqlite');
    const onDisk = openDatabase(file);
    try {
      const own = new BrowserHistory(onDisk.db, () => time);
      // A word only this visit has, in its address and title.
      const marker = 'appointmentsq7z';
      own.record({
        profile: 'personal',
        url: `https://clinic.example/${marker}`,
        title: `Clinic ${marker}`,
        navigated: true,
      });
      const fileHolds = () =>
        readFileSync(file).indexOf(Buffer.from(marker)) !== -1;
      onDisk.db.$client.pragma('wal_checkpoint(TRUNCATE)');
      expect(fileHolds()).toBe(true);
      own.clear('personal', 'all');
      onDisk.db.$client.pragma('wal_checkpoint(TRUNCATE)');
      expect(fileHolds()).toBe(false);
    } finally {
      onDisk.close();
      rmSync(folder, { recursive: true, force: true });
    }
  });

  it(`forgets visits after ${HISTORY_DAYS} days`, () => {
    visit('https://old.example/');
    later((HISTORY_DAYS * 24 + 1) * 60);
    visit('https://new.example/');
    expect(history.list('personal', '', 50).map((v) => v.url)).toEqual([
      'https://new.example/',
    ]);
  });

  it(`keeps at most ${MAX_VISITS} visits, dropping the oldest`, () => {
    const sqlite = opened.db.$client;
    const insert = sqlite.prepare(
      "INSERT INTO browser_visits (profile, url, title, search_text, visited_at) VALUES ('personal', ?, '', ?, ?)",
    );
    sqlite.transaction(() => {
      for (let index = 0; index < MAX_VISITS; index++) {
        insert.run(
          `https://example.com/${index}`,
          `https://example.com/${index}`,
          time.toISOString(),
        );
      }
    })();
    later(1);
    visit('https://latest.example/');
    const { count } = sqlite
      .prepare<[], { count: number }>(
        'SELECT COUNT(*) AS count FROM browser_visits',
      )
      .get()!;
    expect(count).toBe(MAX_VISITS);
    expect(history.list('personal', 'latest', 5)).toHaveLength(1);
  });
});
