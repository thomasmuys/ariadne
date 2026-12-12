import Database from 'better-sqlite3';
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CalendarStore } from '../calendars/store.ts';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { Backups } from './backups.ts';
import { applyStagedRestore } from './restore.ts';
import { keepSecrets } from './secrets.ts';

let dir: string;
let folder: string;
let databasePath: string;
let database: OpenedDatabase;
let backups: Backups;
let calendars: CalendarStore;

const BACKUP = 'ariadne-2026-12-10.sqlite';
const GOOGLE =
  'https://calendar.google.com/calendar/ical/me%40gmail.com/private-0a1b2c3d4e5f/basic.ics';
const OUTLOOK =
  'https://outlook.office365.com/owa/calendar/1f2e/9a8b7c6d/calendar.ics';

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  dir = mkdtempSync(join(tmpdir(), 'ariadne-secrets-'));
  folder = join(dir, 'nas');
  mkdirSync(folder);
  databasePath = join(dir, 'data', 'workspace.sqlite');
  open();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await backups.close();
  database.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

function open(): void {
  database = openDatabase(databasePath);
  calendars = new CalendarStore(database.db);
  backups = new Backups({
    db: database.db,
    busy: () => false,
    onChange: () => undefined,
    now: () => new Date(2026, 11, 10, 7, 30),
  });
}

/** Restarts the host the way `startHost` does, swapping in a staged restore. */
async function restart(): Promise<void> {
  await backups.close();
  database.close();
  applyStagedRestore(databasePath);
  open();
}

async function backUp(): Promise<void> {
  await backups.setFolder(folder);
  await backups.backUpIfDue();
}

/** Each calendar's link, by its name. */
function links(): Record<string, string> {
  const names = new Map(calendars.list().map((c) => [c.id, c.name]));
  return Object.fromEntries(
    calendars.links().map(({ id, url }) => [names.get(id), url]),
  );
}

function linksIn(path: string): string[] {
  const sqlite = new Database(path, { readonly: true });
  try {
    return sqlite
      .prepare<[], string>('SELECT url FROM calendars ORDER BY created_at')
      .pluck()
      .all();
  } finally {
    sqlite.close();
  }
}

/** Writes a link into a backup, as backups made before links stayed out held. */
function writeLink(path: string, id: string, url: string): void {
  const sqlite = new Database(path);
  sqlite.prepare('UPDATE calendars SET url = ? WHERE id = ?').run(url, id);
  sqlite.close();
}

function add(url: string, name: string): string {
  const { id } = calendars.add(url);
  calendars.update(id, { name });
  return id;
}

describe('calendar links in backups', () => {
  it('leaves every calendar link out of a backup, old ones included', async () => {
    // Links of different lengths, replaced and removed, leave old text in
    // free space unless the pages are wiped.
    const work = add(`${OUTLOOK}?v=OLD0`, 'Work');
    for (const [index, length] of [40, 900, 3000].entries()) {
      calendars.update(work, {
        url: `${OUTLOOK}?v=OLD${index + 1}${'a'.repeat(length)}`,
      });
    }
    // Longer than a page: its overflow pages are freed in the live file.
    calendars.update(work, { url: `${OUTLOOK}?v=LONG${'Q7z'.repeat(1300)}` });
    calendars.update(work, { url: OUTLOOK });
    calendars.remove(add(`${GOOGLE}?REMOVED`, 'Gone'));
    add(GOOGLE, 'Family');

    await backUp();

    const path = join(folder, BACKUP);
    expect(linksIn(path)).toEqual(['', '']);
    const backup = new Database(path, { readonly: true });
    try {
      expect(backup.pragma('quick_check', { simple: true })).toBe('ok');
    } finally {
      backup.close();
    }
    const bytes = readFileSync(path).toString('latin1');
    expect(
      bytes.match(/private-0a1b|9a8b7c6d|Q7zQ7z|aaaaaa/)?.[0],
    ).toBeUndefined();
    // The workspace itself keeps them.
    expect(links()).toEqual({ Work: OUTLOOK, Family: GOOGLE });
  });

  it('leaves out old links in pages other tables took over', async () => {
    const work = add(`${OUTLOOK}?v=${'K209'.repeat(2500)}`, 'Work');
    calendars.update(work, { url: OUTLOOK });
    // Another table reuses the pages the long link freed.
    const sqlite = database.db.$client;
    sqlite.exec('CREATE TABLE filler (v TEXT)');
    const insert = sqlite.prepare('INSERT INTO filler VALUES (?)');
    for (let i = 0; i < 6; i += 1) insert.run('f'.repeat(2500));
    sqlite.pragma('wal_checkpoint(TRUNCATE)');

    await backUp();

    const bytes = readFileSync(join(folder, BACKUP)).toString('latin1');
    expect(bytes.includes('K209K209')).toBe(false);
    expect(bytes.includes('9a8b7c6d')).toBe(false);
  });

  it('keeps every calendar working through a restore on the same computer', async () => {
    const work = add(`${OUTLOOK}?THEN`, 'Work');
    calendars.saveFetch(work, {
      name: 'Work',
      events: [
        {
          id: 'review',
          title: 'Design review',
          location: '',
          attendees: [],
          declinedBy: [],
          description: '',
          organizer: '',
          callUrl: null,
          allDay: true,
          start: '2026-12-11',
          end: '2026-12-12',
        },
      ],
    });
    add(GOOGLE, 'Family');
    const gone = add(`${GOOGLE}?GONE`, 'Gone');
    await backUp();

    calendars.update(work, { url: OUTLOOK });
    calendars.remove(gone);
    await backups.restore(BACKUP);
    await restart();

    // The link the user has now, not the one from the day of the backup.
    expect(links()).toEqual({ Work: OUTLOOK, Family: GOOGLE });
    // Added in the same millisecond, they list in no fixed order.
    expect(
      calendars
        .list()
        .map(({ name, hasLink, site }) => [name, hasLink, site])
        .sort(),
    ).toEqual([
      ['Family', true, 'calendar.google.com'],
      // Removed since the backup: back, waiting for its link.
      ['Gone', false, ''],
      ['Work', true, 'outlook.office365.com'],
    ]);
    // Its events from the last fetch came along.
    expect(
      calendars.events('2026-12-01', '2026-12-31').map((e) => e.title),
    ).toEqual(['Design review']);
  });

  it('restores calendars without links on a new computer', async () => {
    add(GOOGLE, 'Family');
    await backUp();
    const staged = join(dir, 'other', 'workspace.sqlite.restore');
    mkdirSync(join(dir, 'other'));
    copyFileSync(join(folder, BACKUP), staged);

    keepSecrets(staged, join(dir, 'other', 'workspace.sqlite'));

    expect(linksIn(staged)).toEqual(['']);
  });

  it('keeps the links of a backup made before links stayed out', async () => {
    const family = add(GOOGLE, 'Family');
    const gone = add(`${GOOGLE}?GONE`, 'Gone');
    await backUp();
    writeLink(join(folder, BACKUP), family, `${GOOGLE}?RESET`);
    writeLink(join(folder, BACKUP), gone, `${GOOGLE}?GONE`);

    calendars.remove(gone);
    await backups.restore(BACKUP);
    await restart();

    expect(links()).toEqual({ Family: GOOGLE, Gone: `${GOOGLE}?GONE` });
  });

  it('leaves the backup as it is when the workspace cannot be read', async () => {
    const family = add(GOOGLE, 'Family');
    await backUp();
    writeLink(join(folder, BACKUP), family, `${GOOGLE}?OLD`);
    const staged = join(dir, 'data', 'workspace.sqlite.restore');
    copyFileSync(join(folder, BACKUP), staged);
    const damaged = join(dir, 'damaged.sqlite');
    writeFileSync(damaged, 'not a database');

    keepSecrets(staged, damaged);

    expect(linksIn(staged)).toEqual([`${GOOGLE}?OLD`]);
  });
});
