import Database from 'better-sqlite3';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect } from 'vitest';
import { SqliteStore } from '../src/service/infrastructure/sqlite-store.ts';
import { sqliteTest as test } from './fixtures/sqlite.ts';

const version7 = readFileSync(
  resolve('fixtures/primary-sqlite/version-7.sql'),
  'utf8',
);

const retainedTables = [
  'content_items',
  'note_heads',
  'note_change_sets',
  'note_revisions',
  'note_receipts',
  'note_outbox',
  'item_links',
  'item_memberships',
  'resource_objects',
  'resources',
  'resource_change_sets',
  'resource_revisions',
  'resource_import_intents',
  'resource_receipts',
  'resource_outbox',
] as const;

function inspect(path: string) {
  const database = new Database(path, { readonly: true, fileMustExist: true });
  try {
    return {
      version: database.pragma('user_version', { simple: true }),
      metadata: database.prepare('SELECT * FROM ariadne_schema').all(),
      migrations: database
        .prepare('SELECT * FROM ariadne_migrations ORDER BY version')
        .all(),
      rows: Object.fromEntries(
        retainedTables.map((table) => [
          table,
          database
            .prepare(
              `SELECT ${table === 'note_change_sets' ? 'id,item_id,actor,occurred_at,base_revision,accepted_revision' : table === 'resource_change_sets' ? 'id,resource_id,actor,created_at,base_revision,new_revision' : table === 'resource_import_intents' ? 'actor,idempotency_key,fingerprint,resource_id,stage_id,hash,byte_length,original_name,media_type,created_at' : '*'} FROM ${table} ORDER BY rowid`,
            )
            .all(),
        ]),
      ),
      integrity: database.pragma('integrity_check', { simple: true }),
      foreignKeys: database.pragma('foreign_key_check'),
    };
  } finally {
    database.close();
  }
}

function backups(root: string): string[] {
  return readdirSync(root)
    .filter((name) => name.startsWith('pre-upgrade-v7-'))
    .map((name) => join(root, name, 'ariadne.sqlite'));
}

function firstBackup(root: string): string {
  const path = backups(root)[0];
  if (!path) throw new Error('Expected a schema 7 backup');
  return path;
}

test('v7 upgrade retains current state, accepted history, receipts, outbox and pending intent', ({
  sqlite,
}) => {
  const raw = sqlite.open();
  raw.exec(version7);
  raw.close();
  const prior = inspect(sqlite.databasePath);
  expect(prior.version).toBe(7);
  expect(prior.rows.note_revisions).toHaveLength(2);
  expect(prior.rows.resource_revisions).toHaveLength(2);
  expect(prior.rows.resource_import_intents).toHaveLength(1);
  expect(prior.integrity).toBe('ok');
  expect(prior.foreignKeys).toEqual([]);

  const store = new SqliteStore(sqlite.databasePath);
  expect(store.status()).toEqual({ schemaVersion: 11, foreignKeys: true });
  store.close();
  const after = inspect(sqlite.databasePath);
  expect(after).toEqual({
    ...prior,
    version: 11,
    metadata: [{ singleton: 1, version: 11 }],
    migrations: [
      ...prior.migrations,
      { version: 8, name: 'append-only-accepted-history' },
      { version: 9, name: 'durable-containers-and-memberships' },
      { version: 10, name: 'recoverable-container-lifecycle' },
      { version: 11, name: 'accepted-change-attribution' },
    ],
  });
  expect(backups(sqlite.root)).toHaveLength(1);
  expect(inspect(firstBackup(sqlite.root))).toEqual(prior);
  new SqliteStore(sqlite.databasePath).close();
  expect(backups(sqlite.root)).toHaveLength(1);
});

test('failed v8 migration preserves the v7 file and backup, then retries the same file', ({
  sqlite,
}) => {
  const raw = sqlite.open();
  raw.exec(version7);
  raw.exec(`CREATE TRIGGER reject_history_upgrade
    BEFORE UPDATE ON ariadne_schema WHEN NEW.version = 8
    BEGIN SELECT RAISE(ABORT, 'injected history upgrade failure'); END`);
  raw.close();
  const beforeBytes = readFileSync(sqlite.databasePath);
  const prior = inspect(sqlite.databasePath);

  expect(() => new SqliteStore(sqlite.databasePath)).toThrow(
    'injected history upgrade failure',
  );
  expect(readFileSync(sqlite.databasePath)).toEqual(beforeBytes);
  expect(inspect(sqlite.databasePath)).toEqual(prior);
  expect(backups(sqlite.root)).toHaveLength(1);
  expect(inspect(firstBackup(sqlite.root))).toEqual(prior);

  const repair = sqlite.open();
  expect(
    repair
      .prepare(
        "SELECT name FROM sqlite_schema WHERE name = 'note_revision_update_rejected'",
      )
      .all(),
  ).toEqual([]);
  repair.exec('DROP TRIGGER reject_history_upgrade');
  repair.close();
  new SqliteStore(sqlite.databasePath).close();
  expect(inspect(sqlite.databasePath).version).toBe(11);
  expect(backups(sqlite.root)).toHaveLength(2);
});

test('accepted history rejects update, delete and alternate-key replacement', ({
  sqlite,
}) => {
  const raw = sqlite.open();
  raw.exec(version7);
  raw.close();
  const store = new SqliteStore(sqlite.databasePath);
  try {
    const cases = [
      [
        'note_revisions',
        'Note revision',
        `INSERT OR REPLACE INTO note_revisions
          SELECT item_id, revision + 10, title, payload_json, actor,
            created_at, change_set_id
          FROM note_revisions WHERE revision = 1`,
      ],
      [
        'note_change_sets',
        'Note change set',
        `INSERT OR REPLACE INTO note_change_sets (id,item_id,actor,occurred_at,base_revision,accepted_revision)
          SELECT id || ':other', item_id, actor, occurred_at,
            base_revision, accepted_revision
          FROM note_change_sets WHERE accepted_revision = 1`,
      ],
      [
        'resource_revisions',
        'Resource revision',
        `INSERT OR REPLACE INTO resource_revisions
          SELECT resource_id, revision + 10, original_name, media_type,
            hash, byte_length, actor, created_at, change_set_id
          FROM resource_revisions WHERE revision = 1`,
      ],
      [
        'resource_change_sets',
        'Resource change set',
        `INSERT OR REPLACE INTO resource_change_sets (id,resource_id,actor,created_at,base_revision,new_revision)
          SELECT id || ':other', resource_id, actor, created_at,
            base_revision, new_revision
          FROM resource_change_sets WHERE new_revision = 1`,
      ],
    ] as const;
    for (const [table, label, alternateUniqueConflict] of cases) {
      expect(() =>
        store.transaction((session) =>
          session.run(`UPDATE ${table} SET actor = actor`),
        ),
      ).toThrow(`${label} is immutable`);
      expect(() =>
        store.transaction((session) => session.run(alternateUniqueConflict)),
      ).toThrow(`${label} is immutable`);
      expect(() =>
        store.transaction((session) => session.run(`DELETE FROM ${table}`)),
      ).toThrow(`${label} is immutable`);
    }
    const oldHash = 'a'.repeat(64);
    expect(() =>
      store.transaction((session) =>
        session.run('DELETE FROM resource_objects WHERE hash = ?', [oldHash]),
      ),
    ).toThrow(/FOREIGN KEY/);
  } finally {
    store.close();
  }
});

test('a rejected replacement rolls back the surrounding current-state write', ({
  sqlite,
}) => {
  const raw = sqlite.open();
  raw.exec(version7);
  raw.close();
  const store = new SqliteStore(sqlite.databasePath);
  const prior = inspect(sqlite.databasePath).rows;
  expect(() => {
    store.transaction((session) => {
      session.run(
        "UPDATE content_items SET title = 'Uncommitted' WHERE id = ?",
        ['87ef915e-06fc-4d13-8f50-4c66b724ce74'],
      );
      session.run(
        'INSERT OR REPLACE INTO note_revisions SELECT * FROM note_revisions WHERE revision = 1',
      );
    });
  }).toThrow('Note revision is immutable');
  store.close();
  expect(inspect(sqlite.databasePath).rows).toEqual(prior);
});

test('accepted history cannot be replaced through an INSERT conflict', ({
  sqlite,
}) => {
  const raw = sqlite.open();
  raw.exec(version7);
  raw.close();
  const store = new SqliteStore(sqlite.databasePath);
  try {
    const cases = [
      ['note_revisions', 'Note revision'],
      ['note_change_sets', 'Note change set'],
      ['resource_revisions', 'Resource revision'],
      ['resource_change_sets', 'Resource change set'],
    ] as const;
    for (const [table, label] of cases) {
      const before = store.read((session) =>
        session.all(`SELECT * FROM ${table} ORDER BY rowid`),
      );
      expect(() => {
        store.transaction((session) => {
          session.run(`INSERT OR REPLACE INTO ${table} SELECT * FROM ${table}`);
        });
      }).toThrow(`${label} is immutable`);
      expect(
        store.read((session) =>
          session.all(`SELECT * FROM ${table} ORDER BY rowid`),
        ),
      ).toEqual(before);
    }
  } finally {
    store.close();
  }
});

test('a failed accepted write leaves current, history, receipt and outbox together', ({
  sqlite,
}) => {
  const raw = sqlite.open();
  raw.exec(version7);
  raw.close();
  const store = new SqliteStore(sqlite.databasePath);
  const prior = inspect(sqlite.databasePath).rows;
  expect(() =>
    store.transaction((session) => {
      session.run(
        "UPDATE content_items SET title = 'Uncommitted' WHERE id = ?",
        ['87ef915e-06fc-4d13-8f50-4c66b724ce74'],
      );
      session.run(
        `INSERT INTO note_change_sets (id,item_id,actor,occurred_at,base_revision,accepted_revision) VALUES
          ('note:next', '87ef915e-06fc-4d13-8f50-4c66b724ce74',
           'local:owner', '2026-09-22T14:00:00.000Z', 2, 3)`,
      );
      session.run(
        `INSERT INTO note_revisions
          SELECT item_id, 3, 'Uncommitted', payload_json, 'local:owner',
            '2026-09-22T14:00:00.000Z', 'note:next'
          FROM note_revisions WHERE revision = 2`,
      );
      session.run(
        `INSERT INTO note_outbox VALUES
          (3, '87ef915e-06fc-4d13-8f50-4c66b724ce74', 3,
           '2026-09-22T14:00:00.000Z')`,
      );
      session.run(
        `INSERT INTO note_receipts VALUES
          ('local:owner', 'note:next', 'fingerprint', '{"status":"saved"}')`,
      );
      throw new Error('injected acceptance failure');
    }),
  ).toThrow('injected acceptance failure');
  store.close();
  expect(inspect(sqlite.databasePath).rows).toEqual(prior);
});
