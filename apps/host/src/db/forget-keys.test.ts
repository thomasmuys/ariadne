import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { forgetSetAsideKeys } from '../backups/restore.ts';
import { wipeFreePages } from './wipe-free-pages.ts';
import { MIGRATIONS_FOLDER, openDatabase } from './index.ts';

let dir: string;

afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** The migrations as they were before `tag`. */
function migrationsBefore(tag: string): string {
  const folder = join(dir, 'drizzle');
  cpSync(MIGRATIONS_FOLDER, folder, { recursive: true });
  const journal = join(folder, 'meta', '_journal.json');
  const parsed = JSON.parse(readFileSync(journal, 'utf8')) as {
    entries: { tag: string }[];
  };
  const at = parsed.entries.findIndex((entry) => entry.tag === tag);
  parsed.entries = parsed.entries.slice(0, at);
  writeFileSync(journal, JSON.stringify(parsed));
  return folder;
}

const KEY = 'sk-ant-secret-key-9876543210';

describe('the subscriptions-only migration', () => {
  it('removes saved API keys, leaves no copy in the file and says so once', () => {
    dir = mkdtempSync(join(tmpdir(), 'ariadne-keys-'));
    const file = join(dir, 'workspace.db');
    const old = openDatabase(file, {
      migrationsFolder: migrationsBefore('0038_no_api_keys'),
    });
    const sqlite = old.db.$client;
    sqlite
      .prepare(
        'INSERT INTO provider_keys (provider, key, updated_at) VALUES (?, ?, ?)',
      )
      .run('anthropic', KEY, '2026-12-01T00:00:00.000Z');
    const project = (name: string, provider: string, model: string) =>
      sqlite
        .prepare(
          "INSERT INTO projects (id, name, position, created_at, updated_at, ai_provider, ai_model) VALUES (?, ?, 0, '2026-12-01', '2026-12-01', ?, ?)",
        )
        .run(name, name, provider, model);
    project('claude', 'anthropic', 'claude-opus-5-5');
    project('gpt', 'openai', 'gpt-6.2-sol');
    project('ollama', 'local', 'qwen3:8b');
    old.close();

    const opened = openDatabase(file);
    const db = opened.db.$client;
    expect(
      db
        .prepare(
          "SELECT count(*) FROM sqlite_master WHERE name = 'provider_keys'",
        )
        .pluck()
        .get(),
    ).toBe(0);
    expect(
      db
        .prepare(
          'SELECT id, ai_provider AS provider, ai_model AS model FROM projects ORDER BY id',
        )
        .all(),
    ).toEqual([
      { id: 'claude', provider: 'claude', model: 'claude-opus-5-5' },
      { id: 'gpt', provider: null, model: null },
      { id: 'ollama', provider: 'local', model: 'qwen3:8b' },
    ]);
    expect(
      db
        .prepare(
          "SELECT value FROM workspace_meta WHERE key = 'ai.removedKeys'",
        )
        .pluck()
        .get(),
    ).toBe('true');
    // Neither the file nor its WAL holds the key, even before closing.
    expect(readFileSync(file).includes(KEY)).toBe(false);
    expect(readFileSync(`${file}-wal`).includes(KEY)).toBe(false);
    opened.close();
  });

  it('says nothing when there were no keys', () => {
    dir = mkdtempSync(join(tmpdir(), 'ariadne-keys-'));
    const opened = openDatabase(join(dir, 'workspace.db'));
    expect(
      opened.db.$client
        .prepare(
          "SELECT count(*) FROM workspace_meta WHERE key = 'ai.removedKeys'",
        )
        .pluck()
        .get(),
    ).toBe(0);
    opened.close();
  });
});

describe('wiping free pages', () => {
  it('zeroes more free pages than one chunk holds', () => {
    dir = mkdtempSync(join(tmpdir(), 'ariadne-keys-'));
    const file = join(dir, 'w.db');
    const sqlite = new Database(file);
    sqlite.exec('CREATE TABLE t (v TEXT)');
    const insert = sqlite.prepare('INSERT INTO t VALUES (?)');
    for (let i = 0; i < 50; i += 1)
      insert.run(`${KEY}-${i}-${'x'.repeat(3000)}`);
    sqlite.exec('DROP TABLE t');
    expect(
      Number(sqlite.pragma('freelist_count', { simple: true })),
    ).toBeGreaterThan(4);
    // Two pages at a time, so the wipe takes many chunks.
    wipeFreePages(
      sqlite,
      2 * Number(sqlite.pragma('page_size', { simple: true })),
    );
    sqlite.close();
    expect(readFileSync(file).includes(KEY)).toBe(false);
  });

  it('removes old keys from the workspaces a restore set aside', () => {
    dir = mkdtempSync(join(tmpdir(), 'ariadne-keys-'));
    const workspace = join(dir, 'workspace.sqlite');
    mkdirSync(join(dir, 'before-restore'));
    const kept = join(dir, 'before-restore', 'workspace-1.sqlite');
    const old = openDatabase(kept, {
      migrationsFolder: migrationsBefore('0038_no_api_keys'),
    });
    old.db.$client
      .prepare(
        'INSERT INTO provider_keys (provider, key, updated_at) VALUES (?, ?, ?)',
      )
      .run('openai', KEY, '2026-12-01T00:00:00.000Z');
    old.close();
    expect(forgetSetAsideKeys(workspace)).toBe(1);
    expect(readFileSync(kept).includes(KEY)).toBe(false);
    // Already clean: nothing to do the next time.
    expect(forgetSetAsideKeys(workspace)).toBe(0);
  });
});
