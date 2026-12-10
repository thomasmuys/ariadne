import Database from 'better-sqlite3';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { PageStore } from '../pages.ts';
import { Backups } from './backups.ts';

let dir: string;
let folder: string;
let database: OpenedDatabase;
let backups: Backups;
let now: Date;
let busy: boolean;
let changes: number;

beforeEach(() => {
  // Failed backups log why; the tests check what the user sees instead.
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  dir = mkdtempSync(join(tmpdir(), 'ariadne-backups-'));
  folder = join(dir, 'nas');
  mkdirSync(folder);
  database = openDatabase(join(dir, 'data', 'workspace.sqlite'));
  now = new Date(2026, 11, 10, 7, 30);
  busy = false;
  changes = 0;
  backups = new Backups({
    db: database.db,
    busy: () => busy,
    onChange: () => (changes += 1),
    now: () => now,
  });
});

afterEach(async () => {
  vi.restoreAllMocks();
  await backups.close();
  database.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** Chooses the backup folder and waits for the backup that starts. */
async function chooseFolder(): Promise<void> {
  await backups.setFolder(folder);
  await backups.backUpIfDue();
}

/** Page titles in a workspace file. */
function titlesIn(path: string): string[] {
  const sqlite = new Database(path, { readonly: true });
  try {
    return sqlite
      .prepare('SELECT title FROM pages ORDER BY title')
      .pluck()
      .all() as string[];
  } finally {
    sqlite.close();
  }
}

describe('Backups', () => {
  it('starts with no folder and nothing to show', async () => {
    expect(await backups.status()).toMatchObject({
      folder: null,
      backups: [],
      running: false,
      problem: null,
      setAsideFolder: join(dir, 'data', 'before-restore'),
      setAside: { count: 0, bytes: 0 },
    });
    await expect(backups.run()).rejects.toThrow('Choose a backup folder');
  });

  it('refuses a folder that is not a full path to an existing folder', async () => {
    await expect(backups.setFolder('nas')).rejects.toThrow('full folder path');
    await expect(backups.setFolder(join(dir, 'missing'))).rejects.toThrow(
      'does not exist',
    );
    expect(backups.folder()).toBeNull();
  });

  it('backs up at once when a folder is chosen, one file a day', async () => {
    new PageStore(database.db).create(null, 'Recipes');
    await chooseFolder();

    expect(readdirSync(folder)).toEqual(['ariadne-2026-12-10.sqlite']);
    expect(titlesIn(join(folder, 'ariadne-2026-12-10.sqlite'))).toEqual([
      'Recipes',
    ]);
    const status = await backups.status();
    expect(status.folder).toBe(folder);
    expect(status.backups).toEqual([
      expect.objectContaining({
        name: 'ariadne-2026-12-10.sqlite',
        day: '2026-12-10',
      }),
    ]);
    expect(status.backups[0]?.bytes).toBeGreaterThan(0);
    expect(changes).toBeGreaterThanOrEqual(2);
  });

  it('waits on close for a backup still checking whether it is due', async () => {
    await chooseFolder();
    now = new Date(2026, 11, 11, 9);
    // Closing while the check still reads the folder must wait for the
    // backup it then starts, before close returns.
    const check = backups.backUpIfDue();
    await backups.close();
    expect(readdirSync(folder).sort()).toEqual([
      'ariadne-2026-12-10.sqlite',
      'ariadne-2026-12-11.sqlite',
    ]);
    await check;
  });

  it('starts no backup once closed', async () => {
    await chooseFolder();
    await backups.close();
    now = new Date(2026, 11, 11, 9);
    await backups.backUpIfDue();
    await expect(backups.run()).rejects.toThrow('shutting down');
    await expect(backups.setFolder(folder)).rejects.toThrow('shutting down');
    expect(readdirSync(folder)).toEqual(['ariadne-2026-12-10.sqlite']);
  });

  it('backs up on demand, replacing that day’s backup', async () => {
    await chooseFolder();
    new PageStore(database.db).create(null, 'Later');
    await backups.run();
    expect(readdirSync(folder)).toEqual(['ariadne-2026-12-10.sqlite']);
    expect(titlesIn(join(folder, 'ariadne-2026-12-10.sqlite'))).toEqual([
      'Later',
    ]);
  });

  it('backs up once a day and keeps the newest seven', async () => {
    writeFileSync(join(folder, 'holiday.jpg'), 'not ours');
    await chooseFolder();
    for (let day = 11; day <= 19; day++) {
      now = new Date(2026, 11, day, 9);
      await backups.backUpIfDue();
      // A second check the same day writes nothing new.
      await backups.backUpIfDue();
    }
    expect(readdirSync(folder).sort()).toEqual([
      'ariadne-2026-12-13.sqlite',
      'ariadne-2026-12-14.sqlite',
      'ariadne-2026-12-15.sqlite',
      'ariadne-2026-12-16.sqlite',
      'ariadne-2026-12-17.sqlite',
      'ariadne-2026-12-18.sqlite',
      'ariadne-2026-12-19.sqlite',
      'holiday.jpg',
    ]);
    const days = (await backups.status()).backups.map((backup) => backup.day);
    expect(days[0]).toBe('2026-12-19');
    expect(days.at(-1)).toBe('2026-12-13');
  });

  it('says when the folder is gone, and recovers once it is back', async () => {
    await chooseFolder();
    rmSync(folder, { recursive: true });
    now = new Date(2026, 11, 11, 9);

    await backups.backUpIfDue();
    expect((await backups.status()).problem).toContain('missing or offline');
    await expect(backups.run()).rejects.toThrow('The last backup failed');

    mkdirSync(folder);
    await backups.run();
    expect((await backups.status()).problem).toBeNull();
  });

  it('clears a folder it could not read once it can again', async () => {
    await chooseFolder();
    const kept = join(dir, 'kept');
    renameSync(folder, kept);
    await backups.backUpIfDue();
    expect((await backups.status()).problem).toContain('Could not read');
    renameSync(kept, folder);
    // Today's backup is there again, so the next check writes nothing.
    await backups.backUpIfDue();
    expect((await backups.status()).problem).toBeNull();
  });

  it('removes copies a crash left half-written', async () => {
    await chooseFolder();
    writeFileSync(join(folder, '.ariadne-2026-12-09.sqlite.partial'), 'half');
    await backups.run();
    expect(readdirSync(folder)).toEqual(['ariadne-2026-12-10.sqlite']);
  });

  it('stages a checked backup for the next start', async () => {
    await chooseFolder();
    const staged = join(dir, 'data', 'workspace.sqlite.restore');

    busy = true;
    await expect(backups.restore('ariadne-2026-12-10.sqlite')).rejects.toThrow(
      'Agents are working',
    );
    busy = false;
    await expect(backups.restore('ariadne-2026-12-09.sqlite')).rejects.toThrow(
      'Could not read the backup',
    );
    expect(existsSync(staged)).toBe(false);

    expect(await backups.restore('ariadne-2026-12-10.sqlite')).toEqual({
      setAside: join(dir, 'data', 'before-restore'),
    });
    expect(existsSync(staged)).toBe(true);
    expect(existsSync(`${staged}.partial`)).toBe(false);
  });

  it('refuses a damaged backup and one from a newer build', async () => {
    await chooseFolder();
    const newer = join(folder, 'ariadne-2026-12-10.sqlite');
    const sqlite = new Database(newer);
    sqlite
      .prepare(
        'INSERT INTO __drizzle_migrations (hash, created_at) VALUES (?, ?)',
      )
      .run('from-the-future', Date.now());
    sqlite.close();
    await expect(backups.restore('ariadne-2026-12-10.sqlite')).rejects.toThrow(
      'newer version of Ariadne',
    );

    writeFileSync(join(folder, 'ariadne-2026-12-09.sqlite'), 'not a database');
    await expect(backups.restore('ariadne-2026-12-09.sqlite')).rejects.toThrow(
      'damaged',
    );
    expect(existsSync(join(dir, 'data', 'workspace.sqlite.restore'))).toBe(
      false,
    );
  });
});
