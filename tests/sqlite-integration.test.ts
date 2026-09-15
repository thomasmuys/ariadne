import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { expect } from 'vitest';
import {
  failureAt,
  InjectedFailure,
  inTransaction,
  withStaleSnapshot,
} from '../tooling/database-scenarios.ts';
import { sqliteTest as test } from './fixtures/sqlite.ts';
import {
  readSyntheticRevision,
  seedSyntheticRevisions,
  syntheticSnapshot,
  writeSyntheticRevision,
} from './fixtures/synthetic-revisions.ts';
import { runNativeProbe } from '../src/service/index.ts';

test('commits current/history atomically and reopens the same database and resource file', ({
  sqlite,
}) => {
  const database = sqlite.open();
  seedSyntheticRevisions(database);
  const resource = join(sqlite.resourcesDirectory, 'original.txt');
  writeFileSync(resource, 'synthetic immutable original', { flag: 'wx' });
  expect(writeSyntheticRevision(database, 1, 'accepted')).toBe('committed');
  const before = syntheticSnapshot(database);
  const reopened = sqlite.restart();
  expect(database.open).toBe(false);
  expect(reopened.name).toBe(sqlite.databasePath);
  expect(syntheticSnapshot(reopened)).toEqual(before);
  expect(readSyntheticRevision(reopened)).toBe(2);
  expect(readFileSync(resource, 'utf8')).toBe('synthetic immutable original');
});

for (const checkpoint of ['after-current', 'after-history']) {
  test(`rolls back real writes after injected failure ${checkpoint}`, ({
    sqlite,
  }) => {
    const database = sqlite.open();
    seedSyntheticRevisions(database);
    const before = syntheticSnapshot(database);
    const failure = failureAt(checkpoint);
    expect(() =>
      writeSyntheticRevision(database, 1, 'must roll back', failure.reach),
    ).toThrow(InjectedFailure);
    expect(failure.hits).toBe(1);
    expect(database.inTransaction).toBe(false);
    expect(syntheticSnapshot(sqlite.restart())).toEqual(before);
  });
}

test('rejects a stale revision after a competing connection commits, without extra history', ({
  sqlite,
}) => {
  const first = sqlite.open();
  seedSyntheticRevisions(first);
  const second = sqlite.open();
  const result = withStaleSnapshot(
    () => readSyntheticRevision(first),
    () => {
      expect(writeSyntheticRevision(second, 1, 'winner')).toBe('committed');
    },
    (revision) => writeSyntheticRevision(first, revision, 'stale overwrite'),
  );
  expect(result).toBe('stale');
  expect(syntheticSnapshot(sqlite.restart())).toEqual({
    current: [{ id: 'sample', revision: 2, body: 'winner' }],
    history: [
      { id: 'sample', revision: 1, body: 'original' },
      { id: 'sample', revision: 2, body: 'winner' },
    ],
  });
  expect(first.open).toBe(false);
  expect(second.open).toBe(false);
});

test('rolls back on a real constraint failure and can then commit successfully', ({
  sqlite,
}) => {
  const database = sqlite.open();
  seedSyntheticRevisions(database);
  const before = syntheticSnapshot(database);
  expect(() => {
    inTransaction(database, () => {
      database
        .prepare('UPDATE synthetic_current SET body = ?')
        .run('partial write');
      database
        .prepare('INSERT INTO synthetic_history VALUES (?, ?, ?)')
        .run('sample', 1, 'duplicate');
    });
  }).toThrow(Database.SqliteError);
  expect(syntheticSnapshot(database)).toEqual(before);
  expect(writeSyntheticRevision(database, 1, 'recovered')).toBe('committed');
  expect(readSyntheticRevision(sqlite.restart())).toBe(2);
});

test('propagates an actual competing write lock and permits retry after rollback', ({
  sqlite,
}) => {
  const first = sqlite.open();
  seedSyntheticRevisions(first);
  const second = sqlite.open();
  first.exec('BEGIN IMMEDIATE');
  try {
    expect(() => writeSyntheticRevision(second, 1, 'blocked')).toThrow(
      expect.objectContaining({ code: 'SQLITE_BUSY' }),
    );
  } finally {
    first.exec('ROLLBACK');
  }
  expect(writeSyntheticRevision(second, 1, 'retry')).toBe('committed');
});

test('nested rollback leaves the outer transaction available and rejects asynchronous callbacks', ({
  sqlite,
}) => {
  const database = sqlite.open();
  seedSyntheticRevisions(database);
  inTransaction(database, () => {
    const failure = failureAt('after-current');
    expect(() =>
      writeSyntheticRevision(database, 1, 'nested failure', failure.reach),
    ).toThrow(InjectedFailure);
    expect(writeSyntheticRevision(database, 1, 'outer winner')).toBe(
      'committed',
    );
  });
  expect(() =>
    inTransaction(database, () => {
      database
        .prepare('UPDATE synthetic_current SET body = ?')
        .run('invalid callback');
      return Promise.resolve();
    }),
  ).toThrow('synchronous callbacks');
  expect(syntheticSnapshot(sqlite.restart()).current).toEqual([
    { id: 'sample', revision: 2, body: 'outer winner' },
  ]);
});

test('reuses the accepted Drizzle probe to recover a failed migration in owned temporary storage', ({
  sqlite,
}) => {
  const options = {
    directory: sqlite.root,
    migrationsDirectory: join(import.meta.dirname, '../fixtures/native-sqlite'),
  };
  const created = runNativeProbe({ ...options, phase: 'create' });
  const priorBytes = readFileSync(created.priorFormatPath);
  const failed = runNativeProbe({ ...options, phase: 'fail' });
  expect(failed.rollbackVerified).toBe(true);
  expect(runNativeProbe({ ...options, phase: 'reopen' }).schemaVersion).toBe(1);
  expect(runNativeProbe({ ...options, phase: 'recover' }).databasePath).toBe(
    created.databasePath,
  );
  expect(runNativeProbe({ ...options, phase: 'reopen' }).schemaVersion).toBe(2);
  expect(readFileSync(created.priorFormatPath)).toEqual(priorBytes);
  expect(existsSync(sqlite.resourcesDirectory)).toBe(true);
});
