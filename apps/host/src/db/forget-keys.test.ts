import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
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
    opened.close();
    // Neither the file nor its WAL holds the key any more.
    for (const name of [file, `${file}-wal`]) {
      let bytes: Buffer;
      try {
        bytes = readFileSync(name);
      } catch {
        continue;
      }
      expect(bytes.includes(KEY)).toBe(false);
    }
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
