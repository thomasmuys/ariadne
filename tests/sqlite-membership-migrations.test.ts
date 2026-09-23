import Database from 'better-sqlite3';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect } from 'vitest';
import { SqliteStore } from '../src/service/infrastructure/sqlite-store.ts';
import { sqliteTest as test } from './fixtures/sqlite.ts';

const version8 = readFileSync(
  resolve('fixtures/primary-sqlite/version-8.sql'),
  'utf8',
);
const containerId = '196d4838-0e04-4de1-9811-42e96b5107e8';
const memberId = '87ef915e-06fc-4d13-8f50-4c66b724ce74';

function inspect(path: string) {
  const db = new Database(path, { readonly: true, fileMustExist: true });
  try {
    return {
      version: db.pragma('user_version', { simple: true }),
      metadata: db.prepare('SELECT version FROM ariadne_schema').get(),
      memberships: db.prepare('SELECT * FROM item_memberships').all(),
      content: db.prepare('SELECT * FROM content_items ORDER BY id').all(),
      noteHistory: db
        .prepare('SELECT * FROM note_revisions ORDER BY rowid')
        .all(),
      resourceHistory: db
        .prepare('SELECT * FROM resource_revisions ORDER BY rowid')
        .all(),
      integrity: db.pragma('integrity_check', { simple: true }),
      foreignKeys: db.pragma('foreign_key_check'),
    };
  } finally {
    db.close();
  }
}

function backups(root: string): string[] {
  return readdirSync(root)
    .filter((name) => name.startsWith('pre-upgrade-v8-'))
    .map((name) => join(root, name, 'ariadne.sqlite'));
}

function firstBackup(root: string): string {
  const path = backups(root)[0];
  if (path === undefined) throw new Error('Expected a schema 8 backup');
  return path;
}

test('upgrades the frozen v8 file with a deterministic membership baseline', ({
  sqlite,
}) => {
  const raw = sqlite.open();
  raw.exec(version8);
  raw.close();
  const prior = inspect(sqlite.databasePath);
  expect(prior.version).toBe(8);
  expect(prior.integrity).toBe('ok');
  expect(prior.foreignKeys).toEqual([]);

  const store = new SqliteStore(sqlite.databasePath);
  expect(store.status()).toEqual({ schemaVersion: 11, foreignKeys: true });
  expect(
    store.read((session) => session.all('SELECT * FROM membership_heads')),
  ).toEqual([
    {
      container_id: containerId,
      member_id: memberId,
      current_revision: 1,
      attached: 1,
    },
  ]);
  expect(
    store.read((session) =>
      session.all(
        'SELECT id,container_id,member_id,actor,occurred_at,base_revision,accepted_revision,attached FROM membership_change_sets',
      ),
    ),
  ).toEqual([
    {
      id: `baseline:${containerId}:${memberId}`,
      container_id: containerId,
      member_id: memberId,
      actor: 'migration:v8',
      occurred_at: '2026-09-21T10:00:00.000Z',
      base_revision: 0,
      accepted_revision: 1,
      attached: 1,
    },
  ]);
  expect(
    store.read((session) => session.all('SELECT * FROM container_revisions')),
  ).toEqual([]);
  store.close();

  expect(inspect(sqlite.databasePath)).toEqual({
    ...prior,
    version: 11,
    metadata: { version: 11 },
  });
  expect(backups(sqlite.root)).toHaveLength(1);
  expect(inspect(firstBackup(sqlite.root))).toEqual(prior);
  new SqliteStore(sqlite.databasePath).close();
  expect(backups(sqlite.root)).toHaveLength(1);
});

test('failed v9 upgrade rolls back baseline, schema and markers, then retries', ({
  sqlite,
}) => {
  const raw = sqlite.open();
  raw.exec(version8);
  raw.exec(`CREATE TRIGGER reject_membership_upgrade
    BEFORE UPDATE ON ariadne_schema WHEN NEW.version = 9
    BEGIN SELECT RAISE(ABORT, 'injected membership upgrade failure'); END`);
  raw.close();
  const bytes = readFileSync(sqlite.databasePath);
  const prior = inspect(sqlite.databasePath);

  expect(() => new SqliteStore(sqlite.databasePath)).toThrow(
    'injected membership upgrade failure',
  );
  expect(readFileSync(sqlite.databasePath)).toEqual(bytes);
  expect(inspect(sqlite.databasePath)).toEqual(prior);
  expect(backups(sqlite.root)).toHaveLength(1);
  expect(inspect(firstBackup(sqlite.root))).toEqual(prior);
  const repair = sqlite.open();
  expect(
    repair
      .prepare("SELECT name FROM sqlite_schema WHERE name = 'membership_heads'")
      .all(),
  ).toEqual([]);
  repair.exec('DROP TRIGGER reject_membership_upgrade');
  repair.close();

  new SqliteStore(sqlite.databasePath).close();
  expect(inspect(sqlite.databasePath).version).toBe(11);
  expect(backups(sqlite.root)).toHaveLength(2);
});

test('accepted membership history rejects update, delete and replacement', ({
  sqlite,
}) => {
  const raw = sqlite.open();
  raw.exec(version8);
  raw.close();
  const store = new SqliteStore(sqlite.databasePath);
  try {
    expect(() =>
      store.transaction((session) =>
        session.run('UPDATE membership_change_sets SET actor = actor'),
      ),
    ).toThrow('Membership change set is immutable');
    expect(() =>
      store.transaction((session) =>
        session.run('DELETE FROM membership_change_sets'),
      ),
    ).toThrow('Membership change set is immutable');
    expect(() =>
      store.transaction((session) =>
        session.run(
          `INSERT OR REPLACE INTO membership_change_sets (id,container_id,member_id,actor,occurred_at,base_revision,accepted_revision,attached)
           SELECT id || ':other', container_id, member_id, actor,
             occurred_at, base_revision, accepted_revision, attached
           FROM membership_change_sets`,
        ),
      ),
    ).toThrow('Membership change set is immutable');
  } finally {
    store.close();
  }
});

test('accepted container creation history is immutable', ({ sqlite }) => {
  const raw = sqlite.open();
  raw.exec(version8);
  raw.close();
  const store = new SqliteStore(sqlite.databasePath);
  try {
    store.transaction((session) => {
      session.run(
        `INSERT INTO container_change_sets
          (id, item_id, actor, occurred_at) VALUES (?, ?, ?, ?)`,
        [
          'container:create',
          containerId,
          'local:owner',
          '2026-09-23T10:00:00.000Z',
        ],
      );
      session.run(
        `INSERT INTO container_revisions
          (item_id, revision, title, description, type, actor, created_at,
           change_set_id) VALUES (?, 1, ?, ?, ?, ?, ?, ?)`,
        [
          containerId,
          'Project',
          'A project',
          'project',
          'local:owner',
          '2026-09-23T10:00:00.000Z',
          'container:create',
        ],
      );
    });
    for (const [table, label] of [
      ['container_change_sets', 'Container change set'],
      ['container_revisions', 'Container revision'],
    ] as const) {
      expect(() =>
        store.transaction((session) =>
          session.run(`UPDATE ${table} SET actor = actor`),
        ),
      ).toThrow(`${label} is immutable`);
      expect(() =>
        store.transaction((session) => session.run(`DELETE FROM ${table}`)),
      ).toThrow(`${label} is immutable`);
      expect(() =>
        store.transaction((session) =>
          session.run(`INSERT OR REPLACE INTO ${table} SELECT * FROM ${table}`),
        ),
      ).toThrow(`${label} is immutable`);
    }
  } finally {
    store.close();
  }
});
