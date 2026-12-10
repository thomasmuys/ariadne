import Database from 'better-sqlite3';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { PageStore } from '../pages.ts';
import { Backups } from './backups.ts';
import { applyStagedRestore } from './restore.ts';

const CHEAP = { logN: 10, r: 8, p: 1 };
const PASSPHRASE = 'correct horse battery';
const TODAY = 'ariadne-2026-12-10.sqlite';

let dir: string;
let folder: string;
let workspacePath: string;
let database: OpenedDatabase;
let backups: Backups;
let now: Date;

function open(): void {
  database = openDatabase(workspacePath);
  backups = new Backups({
    db: database.db,
    busy: () => false,
    onChange: () => undefined,
    now: () => now,
    cost: CHEAP,
  });
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  dir = mkdtempSync(join(tmpdir(), 'ariadne-encrypted-'));
  folder = join(dir, 'nas');
  mkdirSync(folder);
  workspacePath = join(dir, 'data', 'workspace.sqlite');
  now = new Date(2026, 11, 10, 7, 30);
  open();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await backups.close();
  database.close();
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

/** A host start on the same workspace, with nothing in memory. */
async function restart(): Promise<void> {
  await backups.close();
  database.close();
  open();
}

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

describe('Backups with a passphrase', () => {
  it('writes encrypted backups that are not readable as SQLite', async () => {
    new PageStore(database.db).create(null, 'Secret recipes');
    await backups.setFolder(folder);
    await backups.backUpIfDue();
    expect(readdirSync(folder)).toEqual([TODAY]);

    // Turning encryption on makes today's backup again, encrypted.
    await backups.setPassphrase(PASSPHRASE);
    await backups.backUpIfDue();

    // Today's plain backup is replaced by the encrypted one.
    expect(readdirSync(folder)).toEqual([`${TODAY}.enc`]);
    const bytes = readFileSync(join(folder, `${TODAY}.enc`));
    expect(bytes.includes('SQLite format 3')).toBe(false);
    expect(bytes.includes('Secret recipes')).toBe(false);
    expect(() => titlesIn(join(folder, `${TODAY}.enc`))).toThrow();
    const status = await backups.status();
    expect(status.encryption).toBe('on');
    expect(status.backups).toEqual([
      expect.objectContaining({
        name: `${TODAY}.enc`,
        day: '2026-12-10',
        encrypted: true,
      }),
    ]);
  });

  it('restores an encrypted backup with the passphrase it was made with', async () => {
    new PageStore(database.db).create(null, 'Before');
    await backups.setFolder(folder);
    await backups.setPassphrase(PASSPHRASE);
    await backups.run();
    new PageStore(database.db).create(null, 'After');

    await expect(backups.restore(`${TODAY}.enc`, 'wrong one')).rejects.toThrow(
      'That passphrase does not open this backup.',
    );
    // The host's own passphrase opens it with nothing entered.
    await backups.restore(`${TODAY}.enc`);
    await backups.close();
    database.close();
    applyStagedRestore(workspacePath);
    open();
    expect(titlesIn(workspacePath)).toEqual(['Before']);
  });

  it('asks for the passphrase on a computer that does not have it', async () => {
    await backups.setFolder(folder);
    await backups.setPassphrase(PASSPHRASE);
    await backups.run();
    // A new computer: the workspace says backups are encrypted, and nobody
    // has entered the passphrase yet.
    await restart();
    const staged = `${workspacePath}.restore`;

    await expect(backups.restore(`${TODAY}.enc`)).rejects.toThrow(
      'Enter its passphrase',
    );
    await expect(backups.restore(`${TODAY}.enc`, 'wrong one')).rejects.toThrow(
      'does not open this backup',
    );
    expect(existsSync(staged)).toBe(false);
    expect(existsSync(`${staged}.partial`)).toBe(false);

    await backups.restore(`${TODAY}.enc`, PASSPHRASE);
    expect(existsSync(staged)).toBe(true);
  });

  it('tells a passphrase on this computer that no longer fits', async () => {
    await backups.setFolder(folder);
    await backups.setPassphrase(PASSPHRASE);
    await backups.backUpIfDue();
    now = new Date(2026, 11, 11, 9);
    await backups.setPassphrase('a newer passphrase');
    await backups.backUpIfDue();
    await expect(backups.restore(`${TODAY}.enc`)).rejects.toThrow(
      'Enter the one it was made with',
    );
  });

  it('makes no plain backup while it waits for the passphrase', async () => {
    await backups.setFolder(folder);
    await backups.setPassphrase(PASSPHRASE);
    await backups.run();
    await restart();
    now = new Date(2026, 11, 11, 9);

    expect((await backups.status()).encryption).toBe('locked');
    await backups.backUpIfDue();
    expect(readdirSync(folder)).toEqual([`${TODAY}.enc`]);
    // `encryption` says why; the last backup did not fail.
    expect((await backups.status()).problem).toBeNull();
    await expect(backups.run()).rejects.toThrow(
      'Enter it under Encrypt backups',
    );

    // The app sends it at connect, and the skipped backup goes at once.
    await backups.setPassphrase(PASSPHRASE);
    await backups.backUpIfDue();
    expect(readdirSync(folder).sort()).toEqual([
      `${TODAY}.enc`,
      'ariadne-2026-12-11.sqlite.enc',
    ]);
    const status = await backups.status();
    expect(status.encryption).toBe('on');
    expect(status.problem).toBeNull();
  });

  it('writes today again when the passphrase changes, not when it is handed over', async () => {
    await backups.setFolder(folder);
    await backups.setPassphrase(PASSPHRASE);
    await backups.backUpIfDue();
    const first = readFileSync(join(folder, `${TODAY}.enc`));
    // The app handing over the same passphrase at a reconnect changes nothing.
    await backups.setPassphrase(PASSPHRASE);
    await backups.backUpIfDue();
    expect(readFileSync(join(folder, `${TODAY}.enc`)).equals(first)).toBe(true);
    // A new one rewrites today's backup, which the old one no longer opens.
    await backups.setPassphrase('a newer passphrase');
    await backups.backUpIfDue();
    await expect(backups.restore(`${TODAY}.enc`, PASSPHRASE)).rejects.toThrow(
      'does not open',
    );
    await backups.restore(`${TODAY}.enc`);
  });

  it('keeps this workspace’s choice through a restore of an older backup', async () => {
    await backups.setFolder(folder);
    await backups.backUpIfDue();
    await backups.setPassphrase(PASSPHRASE);
    await backups.backUpIfDue();
    // Yesterday's plain backup, from before encryption.
    const yesterday = 'ariadne-2026-12-09.sqlite';
    const sqlite = new Database(workspacePath);
    sqlite
      .prepare("DELETE FROM workspace_meta WHERE key = 'backups.encrypt'")
      .run();
    sqlite.prepare('VACUUM INTO ?').run(join(folder, yesterday));
    sqlite
      .prepare(
        "INSERT INTO workspace_meta (key, value) VALUES ('backups.encrypt', 'on')",
      )
      .run();
    sqlite.close();

    await backups.restore(yesterday);
    await backups.close();
    database.close();
    applyStagedRestore(workspacePath);
    open();
    // No plain backup slips out before the app hands the passphrase over.
    expect((await backups.status()).encryption).toBe('locked');
  });

  it('goes back to plain backups when encryption is turned off', async () => {
    await backups.setFolder(folder);
    await backups.setPassphrase(PASSPHRASE);
    await backups.run();
    await backups.setPassphrase(null);
    expect((await backups.status()).encryption).toBe('off');
    await backups.run();
    expect(readdirSync(folder)).toEqual([TODAY]);
    expect(titlesIn(join(folder, TODAY))).toEqual([]);
  });

  it('keeps seven days whether encrypted or not', async () => {
    await backups.setFolder(folder);
    await backups.backUpIfDue();
    for (let day = 11; day <= 18; day++) {
      now = new Date(2026, 11, day, 9);
      if (day === 14) await backups.setPassphrase(PASSPHRASE);
      await backups.backUpIfDue();
    }
    expect(readdirSync(folder).sort()).toEqual([
      'ariadne-2026-12-12.sqlite',
      'ariadne-2026-12-13.sqlite',
      'ariadne-2026-12-14.sqlite.enc',
      'ariadne-2026-12-15.sqlite.enc',
      'ariadne-2026-12-16.sqlite.enc',
      'ariadne-2026-12-17.sqlite.enc',
      'ariadne-2026-12-18.sqlite.enc',
    ]);
  });
});
