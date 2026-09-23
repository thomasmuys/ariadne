import { syncBuiltinESMExports } from 'node:module';
import Database from 'better-sqlite3';
import fs, {
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, vi } from 'vitest';
import { sqliteTest as test } from './fixtures/sqlite.ts';
import { SqliteStore } from '../src/service/infrastructure/sqlite-store.ts';

const prior = readFileSync(
  resolve('fixtures/primary-sqlite/version-1.sql'),
  'utf8',
);
function backups(root: string): string[] {
  return readdirSync(root)
    .filter((name) => name.startsWith('pre-upgrade-v1-'))
    .map((name) => join(root, name, 'ariadne.sqlite'));
}
function firstBackup(root: string): string {
  const path = backups(root)[0];
  if (!path) throw new Error('Expected a pre-upgrade backup');
  return path;
}
function inspect(path: string) {
  const database = new Database(path, { readonly: true, fileMustExist: true });
  try {
    return {
      version: database.pragma('user_version', { simple: true }),
      metadata: database.prepare('SELECT * FROM ariadne_schema').all(),
      rows: database
        .prepare('SELECT * FROM retained_content ORDER BY id')
        .all(),
      integrity: database.pragma('integrity_check', { simple: true }),
    };
  } finally {
    database.close();
  }
}

test('upgrades the immutable released fixture once, retaining a consistent prior-format backup and reopening', ({
  sqlite,
}) => {
  const raw = sqlite.open();
  raw.exec(prior);
  raw.close();
  const before = inspect(sqlite.databasePath);
  let store = new SqliteStore(sqlite.databasePath);
  expect(store.status()).toEqual({ schemaVersion: 11, foreignKeys: true });
  expect(store.read((s) => s.all('SELECT * FROM ariadne_migrations'))).toEqual([
    { version: 2, name: 'record-schema-migrations' },
    { version: 3, name: 'stable-typed-content' },
    { version: 4, name: 'versioned-editor-documents' },
    { version: 5, name: 'durable-note-revisions' },
    { version: 6, name: 'relational-relationships' },
    { version: 7, name: 'immutable-resource-originals' },
    { version: 8, name: 'append-only-accepted-history' },
    { version: 9, name: 'durable-containers-and-memberships' },
    { version: 10, name: 'recoverable-container-lifecycle' },
    { version: 11, name: 'accepted-change-attribution' },
  ]);
  store.close();
  const paths = backups(sqlite.root);
  expect(paths).toHaveLength(1);
  expect(inspect(firstBackup(sqlite.root))).toEqual(before);
  expect(inspect(sqlite.databasePath)).toEqual({
    ...before,
    version: 11,
    metadata: [{ singleton: 1, version: 11 }],
  });
  store = new SqliteStore(sqlite.databasePath);
  store.close();
  expect(backups(sqlite.root)).toEqual(paths);
});

test('recovers a prior-format snapshot into a separate profile without replacing intervening original data', ({
  sqlite,
}) => {
  // The producer case above verifies that an actual generated backup has this
  // exact released format and content. Independently exercise its recovery
  // consumer, with one snapshot upgrade rather than a second producer cycle.
  const raw = sqlite.open();
  raw.exec(prior);
  raw.close();
  const snapshot = join(sqlite.root, 'selected-prior-snapshot.sqlite');
  copyFileSync(sqlite.databasePath, snapshot);
  const priorState = inspect(snapshot);
  const snapshotBytes = readFileSync(snapshot);
  const original = sqlite.open();
  original.exec(
    "INSERT INTO retained_content VALUES ('later-work', 'must remain in original')",
  );
  original.close();
  const originalBytes = readFileSync(sqlite.databasePath);
  const originalState = inspect(sqlite.databasePath);

  const recoveredDirectory = join(sqlite.root, 'recovered');
  mkdirSync(recoveredDirectory);
  const recovered = join(recoveredDirectory, 'ariadne.sqlite');
  copyFileSync(snapshot, recovered);
  const restored = new SqliteStore(recovered);
  restored.close();
  expect(inspect(recovered)).toEqual({
    ...priorState,
    version: 11,
    metadata: [{ singleton: 1, version: 11 }],
  });
  expect(inspect(firstBackup(recoveredDirectory))).toEqual(priorState);
  expect(readFileSync(snapshot)).toEqual(snapshotBytes);
  expect(readFileSync(sqlite.databasePath)).toEqual(originalBytes);
  expect(inspect(sqlite.databasePath)).toEqual(originalState);
  expect(originalState.rows).toHaveLength(2);
});
test('failed upgrade rolls back schema and both version markers, preserves backup, and retries the same file after repair', ({
  sqlite,
}) => {
  const raw = sqlite.open();
  raw.exec(prior);
  raw.exec(
    "CREATE TRIGGER reject_upgrade BEFORE UPDATE ON ariadne_schema BEGIN SELECT RAISE(ABORT, 'injected upgrade failure'); END",
  );
  raw.close();
  const bytes = readFileSync(sqlite.databasePath);
  const before = inspect(sqlite.databasePath);
  expect(() => new SqliteStore(sqlite.databasePath)).toThrow(
    'injected upgrade failure',
  );
  expect(readFileSync(sqlite.databasePath)).toEqual(bytes);
  expect(inspect(sqlite.databasePath)).toEqual(before);
  expect(backups(sqlite.root)).toHaveLength(1);
  expect(inspect(firstBackup(sqlite.root))).toEqual(before);
  const repair = sqlite.open();
  expect(
    repair
      .prepare(
        "SELECT name FROM sqlite_schema WHERE name = 'ariadne_migrations'",
      )
      .all(),
  ).toEqual([]);
  repair.exec('DROP TRIGGER reject_upgrade');
  repair.close();
  new SqliteStore(sqlite.databasePath).close();
  expect(inspect(sqlite.databasePath).rows).toEqual(before.rows);
  expect(inspect(sqlite.databasePath).version).toBe(11);
  expect(backups(sqlite.root)).toHaveLength(2);
});

test('backup storage failure prevents all upgrade writes and permits a later retry', ({
  sqlite,
}) => {
  const raw = sqlite.open();
  raw.exec(prior);
  raw.close();
  const before = readFileSync(sqlite.databasePath);
  const flush = vi.spyOn(fs, 'fsyncSync').mockImplementationOnce(() => {
    throw new Error('injected backup I/O failure');
  });
  syncBuiltinESMExports();
  try {
    expect(() => new SqliteStore(sqlite.databasePath)).toThrow(
      'injected backup I/O failure',
    );
  } finally {
    flush.mockRestore();
    syncBuiltinESMExports();
  }
  expect(readFileSync(sqlite.databasePath)).toEqual(before);
  expect(inspect(sqlite.databasePath).version).toBe(1);
  new SqliteStore(sqlite.databasePath).close();
  expect(inspect(sqlite.databasePath).version).toBe(11);
});

test('future schemas are rejected untouched with no backup or reset', ({
  sqlite,
}) => {
  const raw = sqlite.open();
  raw.exec(prior);
  raw.exec('UPDATE ariadne_schema SET version = 12; PRAGMA user_version = 12');
  raw.close();
  const before = readFileSync(sqlite.databasePath);
  expect(() => new SqliteStore(sqlite.databasePath)).toThrow(
    'compatible application version',
  );
  expect(readFileSync(sqlite.databasePath)).toEqual(before);
  expect(backups(sqlite.root)).toEqual([]);
  expect(inspect(sqlite.databasePath).rows).toEqual([
    { id: 'stable-one', body: 'retained prior-format content' },
  ]);
});

test('write contention prevents backup and migration; releasing the writer allows safe upgrade', ({
  sqlite,
}) => {
  const raw = sqlite.open();
  raw.exec(prior);
  raw.exec('BEGIN IMMEDIATE');
  try {
    expect(() => new SqliteStore(sqlite.databasePath)).toThrow(/locked/);
    expect(backups(sqlite.root)).toEqual([]);
  } finally {
    raw.exec('ROLLBACK');
    raw.close();
  }
  new SqliteStore(sqlite.databasePath).close();
  expect(inspect(sqlite.databasePath).version).toBe(11);
});

test('backs up committed WAL contents while excluding a competing write during the snapshot', ({
  sqlite,
}) => {
  const raw = sqlite.open();
  raw.exec(prior);
  raw.pragma('journal_mode = WAL');
  raw.exec(
    "INSERT INTO retained_content VALUES ('wal-two', 'committed in WAL')",
  );
  const expected = inspect(sqlite.databasePath);
  const realFlush = fs.fsyncSync;
  const flush = vi
    .spyOn(fs, 'fsyncSync')
    .mockImplementationOnce((descriptor) => {
      expect(() =>
        raw.exec("INSERT INTO retained_content VALUES ('race', 'not allowed')"),
      ).toThrow(/locked/);
      realFlush(descriptor);
    });
  syncBuiltinESMExports();
  try {
    new SqliteStore(sqlite.databasePath).close();
    expect(flush).toHaveBeenCalledOnce();
  } finally {
    flush.mockRestore();
    syncBuiltinESMExports();
    raw.close();
  }
  expect(inspect(firstBackup(sqlite.root))).toEqual(expected);
  expect(inspect(sqlite.databasePath).rows).toEqual(expected.rows);
});

test('rejects a changed migration ledger without mutating a current database', ({
  sqlite,
}) => {
  new SqliteStore(sqlite.databasePath).close();
  const raw = sqlite.open();
  raw.exec("UPDATE ariadne_migrations SET name = 'unknown'");
  raw.close();
  const before = readFileSync(sqlite.databasePath);
  expect(() => new SqliteStore(sqlite.databasePath)).toThrow(
    'migration history',
  );
  expect(readFileSync(sqlite.databasePath)).toEqual(before);
});
