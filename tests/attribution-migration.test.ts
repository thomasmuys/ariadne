import Database from 'better-sqlite3';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect } from 'vitest';
import { SqliteStore } from '../src/service/infrastructure/sqlite-store.ts';
import { sqliteTest as test } from './fixtures/sqlite.ts';

const frozen = readFileSync(
  resolve('fixtures/primary-sqlite/version-10.sql'),
  'utf8',
);
const tables = [
  'note_change_sets',
  'resource_change_sets',
  'container_change_sets',
  'container_lifecycle_change_sets',
  'membership_change_sets',
] as const;

function snapshot(path: string) {
  const db = new Database(path, { readonly: true, fileMustExist: true });
  try {
    const history = Object.fromEntries(
      tables.map((table) => [
        table,
        db.prepare(`SELECT * FROM ${table} ORDER BY id`).all(),
      ]),
    );
    return {
      version: db.pragma('user_version', { simple: true }),
      history,
      integrity: db.pragma('integrity_check', { simple: true }),
      foreignKeys: db.pragma('foreign_key_check'),
    };
  } finally {
    db.close();
  }
}

function backup(root: string): string {
  const names = readdirSync(root).filter((name) =>
    name.startsWith('pre-upgrade-v10-'),
  );
  expect(names).toHaveLength(1);
  const name = names[0];
  if (!name) throw new Error('Missing schema 10 backup');
  return join(root, name, 'ariadne.sqlite');
}

test('frozen schema 10 retains all accepted history and marks unknown authorship honestly', ({
  sqlite,
}) => {
  const raw = sqlite.open();
  raw.exec(frozen);
  raw.close();
  const before = snapshot(sqlite.databasePath);
  expect(before.version).toBe(10);
  expect(
    Object.values(before.history).every(
      (rows) => Array.isArray(rows) && rows.length > 0,
    ),
  ).toBe(true);
  const store = new SqliteStore(sqlite.databasePath);
  expect(store.status().schemaVersion).toBe(11);
  expect(
    store.read((session) =>
      session.all(
        'SELECT actor,actor_identity,authorship_kind,external_session_id FROM resource_import_intents',
      ),
    ),
  ).toEqual([
    {
      actor: 'local:owner',
      actor_identity: null,
      authorship_kind: 'unknown',
      external_session_id: null,
    },
  ]);
  store.close();
  const after = snapshot(sqlite.databasePath);
  for (const table of tables) {
    const oldRows = before.history[table] as Record<string, unknown>[];
    const newRows = after.history[table] as Record<string, unknown>[];
    expect(
      newRows.map((row) => {
        const legacy = { ...row };
        delete legacy.authorship_kind;
        delete legacy.external_session_id;
        return legacy;
      }),
    ).toEqual(oldRows);
    expect(
      newRows.every(
        (row) =>
          row.authorship_kind === 'unknown' && row.external_session_id === null,
      ),
    ).toBe(true);
  }
  expect(after.integrity).toBe('ok');
  expect(after.foreignKeys).toEqual([]);
  expect(snapshot(backup(sqlite.root))).toEqual(before);
  new SqliteStore(sqlite.databasePath).close();
  expect(snapshot(sqlite.databasePath)).toEqual(after);
});

test('failed schema 11 upgrade rolls back and retries the same schema 10 file', ({
  sqlite,
}) => {
  const raw = sqlite.open();
  raw.exec(frozen);
  raw.exec(`CREATE TRIGGER reject_attribution_upgrade
    BEFORE UPDATE ON ariadne_schema WHEN NEW.version = 11
    BEGIN SELECT RAISE(ABORT, 'injected attribution upgrade failure'); END`);
  raw.close();
  const bytes = readFileSync(sqlite.databasePath);
  const before = snapshot(sqlite.databasePath);
  expect(() => new SqliteStore(sqlite.databasePath)).toThrow(
    'injected attribution upgrade failure',
  );
  expect(readFileSync(sqlite.databasePath)).toEqual(bytes);
  expect(snapshot(sqlite.databasePath)).toEqual(before);
  expect(snapshot(backup(sqlite.root))).toEqual(before);
  const repair = new Database(sqlite.databasePath);
  repair.exec('DROP TRIGGER reject_attribution_upgrade');
  repair.close();
  new SqliteStore(sqlite.databasePath).close();
  expect(snapshot(sqlite.databasePath).version).toBe(11);
});
