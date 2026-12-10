import Database from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { providerKeys } from '../db/schema.ts';
import { Backups } from './backups.ts';
import { applyStagedRestore } from './restore.ts';
import { keepSecrets } from './secrets.ts';

let dir: string;
let folder: string;
let databasePath: string;
let database: OpenedDatabase;
let backups: Backups;

const BACKUP = 'ariadne-2026-12-10.sqlite';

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

function setKey(provider: string, key: string): void {
  const updatedAt = new Date().toISOString();
  database.db
    .insert(providerKeys)
    .values({ provider, key, updatedAt })
    .onConflictDoUpdate({
      target: providerKeys.provider,
      set: { key, updatedAt },
    })
    .run();
}

/** Writes a key into a workspace file, as backups made before #570 held. */
function writeKey(path: string, key: string): void {
  const sqlite = new Database(path);
  sqlite
    .prepare(
      'INSERT INTO provider_keys (provider, key, updated_at) VALUES (?, ?, ?)',
    )
    .run('openai', key, '2026-12-01T00:00:00.000Z');
  sqlite.close();
}

function keysIn(path: string): string[] {
  const sqlite = new Database(path, { readonly: true });
  try {
    return sqlite
      .prepare<[], string>('SELECT key FROM provider_keys')
      .pluck()
      .all();
  } finally {
    sqlite.close();
  }
}

function keys(): Record<string, string> {
  return Object.fromEntries(
    database.db
      .select()
      .from(providerKeys)
      .all()
      .map((row) => [row.provider, row.key]),
  );
}

describe('secrets in backups', () => {
  it('leaves every provider key out of a backup, old ones included', async () => {
    // Keys of different lengths, replaced and removed, leave old text in
    // free space unless the table's pages are wiped.
    for (const [index, length] of [40, 900, 120, 3000].entries()) {
      setKey('anthropic', `sk-ant-OLD${index}-${'a'.repeat(length)}`);
    }
    // Longer than a page: its overflow pages are freed in the live file.
    setKey('anthropic', `sk-ant-LONG-${'Q7z'.repeat(3000)}`);
    setKey('anthropic', 'sk-ant-NOW-key');
    setKey('openai', 'sk-proj-REMOVED');
    database.db
      .delete(providerKeys)
      .where(eq(providerKeys.provider, 'openai'))
      .run();
    setKey('openai', 'sk-proj-NOW-key');
    setKey('google', 'AIza-NOW-key');

    await backups.setFolder(folder);
    await backups.backUpIfDue();

    const path = join(folder, BACKUP);
    const backup = new Database(path, { readonly: true });
    try {
      expect(
        backup.prepare('SELECT count(*) FROM provider_keys').pluck().get(),
      ).toBe(0);
      // The table is still there, so a restore opens it as usual.
      expect(backup.pragma('quick_check', { simple: true })).toBe('ok');
    } finally {
      backup.close();
    }
    const bytes = readFileSync(path).toString('latin1');
    expect(bytes).not.toMatch(/sk-ant-|sk-proj-|AIza-|Q7zQ7z|aaaaaa/);
    // The workspace itself keeps them.
    expect(keys()).toEqual({
      anthropic: 'sk-ant-NOW-key',
      openai: 'sk-proj-NOW-key',
      google: 'AIza-NOW-key',
    });
  });

  it('keeps the keys the workspace has now through a restore', async () => {
    setKey('anthropic', 'sk-ant-THEN');
    setKey('openai', 'sk-proj-THEN');
    await backups.setFolder(folder);
    await backups.backUpIfDue();

    database.db.delete(providerKeys).run();
    setKey('anthropic', 'sk-ant-NOW');
    setKey('google', 'AIza-NOW');
    await backups.restore(BACKUP);
    await restart();

    expect(keys()).toEqual({ anthropic: 'sk-ant-NOW', google: 'AIza-NOW' });
  });

  it('replaces the keys of a backup made before they were left out', async () => {
    await backups.setFolder(folder);
    await backups.backUpIfDue();
    writeKey(join(folder, BACKUP), 'sk-proj-REVOKED');

    setKey('anthropic', 'sk-ant-NOW');
    await backups.restore(BACKUP);
    await restart();

    expect(keys()).toEqual({ anthropic: 'sk-ant-NOW' });
  });

  it('leaves the backup’s keys when there was no workspace to replace', async () => {
    await backups.setFolder(folder);
    await backups.backUpIfDue();
    const staged = join(dir, 'data', 'workspace.sqlite.restore');
    writeKey(join(folder, BACKUP), 'sk-proj-FROM-BACKUP');
    copyFileSync(join(folder, BACKUP), staged);

    keepSecrets(staged, join(dir, 'data', 'missing.sqlite'));

    expect(keysIn(staged)).toEqual(['sk-proj-FROM-BACKUP']);
    expect(existsSync(join(dir, 'data', 'missing.sqlite'))).toBe(false);
  });

  it('clears the backup’s keys when the workspace cannot be read', async () => {
    await backups.setFolder(folder);
    await backups.backUpIfDue();
    const staged = join(dir, 'data', 'workspace.sqlite.restore');
    writeKey(join(folder, BACKUP), 'sk-proj-REVOKED');
    copyFileSync(join(folder, BACKUP), staged);
    const damaged = join(dir, 'damaged.sqlite');
    writeFileSync(damaged, 'not a database');

    keepSecrets(staged, damaged);

    expect(keysIn(staged)).toEqual([]);
  });
});
