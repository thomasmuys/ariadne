import Database from 'better-sqlite3';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect } from 'vitest';
import { SqliteStore } from '../src/service/infrastructure/sqlite-store.ts';
import { sqliteTest as test } from './fixtures/sqlite.ts';

const releasedVersion6 = readFileSync(
  resolve('fixtures/primary-sqlite/version-6.sql'),
  'utf8',
);

function inspectPrior(path: string) {
  const database = new Database(path, { readonly: true, fileMustExist: true });
  try {
    return {
      version: database.pragma('user_version', { simple: true }),
      metadata: database.prepare('SELECT * FROM ariadne_schema').all(),
      migrations: database
        .prepare('SELECT * FROM ariadne_migrations ORDER BY version')
        .all(),
      content: database
        .prepare('SELECT * FROM content_items ORDER BY id')
        .all(),
      noteRevisions: database
        .prepare('SELECT * FROM note_revisions ORDER BY item_id, revision')
        .all(),
      links: database.prepare('SELECT * FROM item_links').all(),
      memberships: database.prepare('SELECT * FROM item_memberships').all(),
      integrity: database.pragma('integrity_check', { simple: true }),
    };
  } finally {
    database.close();
  }
}

function backups(root: string): string[] {
  return readdirSync(root)
    .filter((name) => name.startsWith('pre-upgrade-v6-'))
    .map((name) => join(root, name, 'ariadne.sqlite'));
}

function firstBackup(root: string): string {
  const path = backups(root)[0];
  if (!path) throw new Error('Expected a version 6 backup');
  return path;
}

test('upgrades a frozen v6 library and keeps its notes and relationships in the verified backup', ({
  sqlite,
}) => {
  const raw = sqlite.open();
  raw.exec(releasedVersion6);
  raw.close();
  const prior = inspectPrior(sqlite.databasePath);
  expect(prior.version).toBe(6);
  expect(prior.content).toHaveLength(3);
  expect(prior.noteRevisions).toHaveLength(1);
  expect(prior.links).toHaveLength(1);
  expect(prior.memberships).toHaveLength(1);

  const store = new SqliteStore(sqlite.databasePath);
  try {
    expect(store.status()).toEqual({ schemaVersion: 11, foreignKeys: true });
    expect(
      store.read((session) =>
        session.get('SELECT name FROM ariadne_migrations WHERE version = 7'),
      ),
    ).toEqual({ name: 'immutable-resource-originals' });
    expect(
      store.read((session) => session.all('SELECT * FROM resources')),
    ).toEqual([]);
  } finally {
    store.close();
  }

  const after = inspectPrior(sqlite.databasePath);
  expect(after).toEqual({
    ...prior,
    version: 11,
    metadata: [{ singleton: 1, version: 11 }],
    migrations: [
      ...prior.migrations,
      { version: 7, name: 'immutable-resource-originals' },
      { version: 8, name: 'append-only-accepted-history' },
      { version: 9, name: 'durable-containers-and-memberships' },
      { version: 10, name: 'recoverable-container-lifecycle' },
      { version: 11, name: 'accepted-change-attribution' },
    ],
  });
  const paths = backups(sqlite.root);
  expect(paths).toHaveLength(1);
  expect(inspectPrior(firstBackup(sqlite.root))).toEqual(prior);
  new SqliteStore(sqlite.databasePath).close();
  expect(backups(sqlite.root)).toEqual(paths);
});

test('a failed v7 migration rolls back and retries the same v6 file after repair', ({
  sqlite,
}) => {
  const raw = sqlite.open();
  raw.exec(releasedVersion6);
  raw.exec(`CREATE TRIGGER reject_resource_upgrade
    BEFORE UPDATE ON ariadne_schema
    WHEN NEW.version = 7
    BEGIN SELECT RAISE(ABORT, 'injected resource upgrade failure'); END`);
  raw.close();
  const originalBytes = readFileSync(sqlite.databasePath);
  const prior = inspectPrior(sqlite.databasePath);

  expect(() => new SqliteStore(sqlite.databasePath)).toThrow(
    'injected resource upgrade failure',
  );
  expect(readFileSync(sqlite.databasePath)).toEqual(originalBytes);
  expect(inspectPrior(sqlite.databasePath)).toEqual(prior);
  expect(backups(sqlite.root)).toHaveLength(1);
  expect(inspectPrior(firstBackup(sqlite.root))).toEqual(prior);

  const repair = sqlite.open();
  expect(
    repair
      .prepare("SELECT name FROM sqlite_schema WHERE name = 'resources'")
      .all(),
  ).toEqual([]);
  repair.exec('DROP TRIGGER reject_resource_upgrade');
  repair.close();
  new SqliteStore(sqlite.databasePath).close();
  expect(inspectPrior(sqlite.databasePath).version).toBe(11);
  expect(backups(sqlite.root)).toHaveLength(2);
});

test('current and retained resource revisions protect immutable original metadata', ({
  sqlite,
}) => {
  const store = new SqliteStore(sqlite.databasePath);
  const hash = 'a'.repeat(64);
  const replacementHash = 'b'.repeat(64);
  const resourceId = '13f480d2-e6dd-4c81-b178-3a0f76e576c9';
  try {
    store.transaction((session) => {
      session.run('INSERT INTO resource_objects VALUES (?, ?, ?)', [
        hash,
        4,
        '2026-09-23T10:00:00.000Z',
      ]);
      session.run('INSERT INTO resources VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
        resourceId,
        'image.png',
        'image/png',
        hash,
        4,
        '2026-09-23T10:00:00.000Z',
        '2026-09-23T10:00:00.000Z',
        1,
      ]);
      session.run(
        'INSERT INTO resource_change_sets (id,resource_id,actor,created_at,base_revision,new_revision) VALUES (?, ?, ?, ?, ?, ?)',
        [
          'resource:create',
          resourceId,
          'test',
          '2026-09-23T10:00:00.000Z',
          0,
          1,
        ],
      );
      session.run(
        'INSERT INTO resource_revisions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          resourceId,
          1,
          'image.png',
          'image/png',
          hash,
          4,
          'test',
          '2026-09-23T10:00:00.000Z',
          'resource:create',
        ],
      );
    });
    store.transaction((session) => {
      session.run('INSERT INTO resource_objects VALUES (?, ?, ?)', [
        replacementHash,
        5,
        '2026-09-23T11:00:00.000Z',
      ]);
      session.run(
        'INSERT INTO resource_change_sets (id,resource_id,actor,created_at,base_revision,new_revision) VALUES (?, ?, ?, ?, ?, ?)',
        [
          'resource:replace',
          resourceId,
          'test',
          '2026-09-23T11:00:00.000Z',
          1,
          2,
        ],
      );
      session.run(
        'INSERT INTO resource_revisions VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          resourceId,
          2,
          'new-image.png',
          'image/png',
          replacementHash,
          5,
          'test',
          '2026-09-23T11:00:00.000Z',
          'resource:replace',
        ],
      );
      session.run(
        `UPDATE resources SET original_name = ?, hash = ?, byte_length = ?,
        current_revision = ?, updated_at = ? WHERE id = ?`,
        [
          'new-image.png',
          replacementHash,
          5,
          2,
          '2026-09-23T11:00:00.000Z',
          resourceId,
        ],
      );
    });
    expect(
      store.read((session) =>
        session.get('SELECT hash FROM resources WHERE id = ?', [resourceId]),
      ),
    ).toEqual({ hash: replacementHash });
    expect(() => {
      store.transaction((session) => {
        session.run('DELETE FROM resource_objects WHERE hash = ?', [hash]);
      });
    }).toThrow(/FOREIGN KEY/);
    expect(() => {
      store.transaction((session) => {
        session.run(
          'UPDATE resource_objects SET byte_length = 5 WHERE hash = ?',
          [hash],
        );
      });
    }).toThrow('Resource object metadata is immutable');
    expect(() => {
      store.transaction((session) => {
        session.run(
          'UPDATE resource_revisions SET original_name = ? WHERE resource_id = ?',
          ['changed.png', resourceId],
        );
      });
    }).toThrow('Resource revision is immutable');
  } finally {
    store.close();
  }
});
