import { fork } from 'node:child_process';
import { once } from 'node:events';
import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect } from 'vitest';
import { sqliteTest as test } from './fixtures/sqlite.ts';
import {
  SqliteStore,
  sqliteBusyTimeoutMs,
  sqliteWriteQueueLimit,
} from '../src/service/infrastructure/sqlite-store.ts';

function child(path: string, mode: string) {
  return fork(resolve('tests/fixtures/wal-process.ts'), [path, mode], {
    execArgv: [],
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
}

test('WAL readers retain their snapshot while queued writes commit; checkpoints report held readers', async ({
  sqlite,
}) => {
  const store = new SqliteStore(sqlite.databasePath);
  const reader = sqlite.open();
  try {
    expect(reader.pragma('journal_mode', { simple: true })).toBe('wal');
    store.transaction((s) => {
      s.run('CREATE TABLE records (id INTEGER PRIMARY KEY, body TEXT)');
      s.run("INSERT INTO records VALUES (1, 'old')");
    });
    reader.exec('BEGIN');
    expect(reader.prepare('SELECT body FROM records').get()).toEqual({
      body: 'old',
    });
    await store.write((s) => s.run("UPDATE records SET body = 'new'"));
    expect(reader.prepare('SELECT body FROM records').get()).toEqual({
      body: 'old',
    });
    expect(store.read((s) => s.get('SELECT body FROM records'))).toEqual({
      body: 'new',
    });
    const partial = store.checkpoint();
    expect(partial.checkpointed).toBeLessThan(partial.log);
    expect(store.checkpoint('TRUNCATE').busy).toBe(1);
    reader.exec('COMMIT');
    expect(reader.prepare('SELECT body FROM records').get()).toEqual({
      body: 'new',
    });
    expect(store.checkpoint('TRUNCATE')).toEqual({
      busy: 0,
      log: 0,
      checkpointed: 0,
    });
    expect(statSync(`${sqlite.databasePath}-wal`).size).toBe(0);
  } finally {
    store.close();
  }
});

test('FIFO queue rolls back a failed unit, continues, bounds admission and forbids bypass', async ({
  sqlite,
}) => {
  const store = new SqliteStore(sqlite.databasePath);
  try {
    store.transaction((s) =>
      s.run('CREATE TABLE records (id INTEGER PRIMARY KEY, body TEXT)'),
    );
    const seen: number[] = [];
    const writes = Array.from({ length: sqliteWriteQueueLimit }, (_, id) =>
      store.write((s) => {
        seen.push(id);
        s.run('INSERT INTO records VALUES (?, ?)', [id, 'value']);
        if (id === 2) throw new Error('deliberate failure');
        return id;
      }),
    );
    await expect(store.write(() => 99)).rejects.toThrow('queue is full');
    const outcomes = await Promise.allSettled(writes);
    expect(outcomes[2]?.status).toBe('rejected');
    expect(outcomes.filter((r) => r.status === 'fulfilled')).toHaveLength(7);
    expect(seen).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(
      store.read((s) => s.get('SELECT count(*) AS n FROM records')),
    ).toEqual({ n: 7 });
    const waiting = store.write(() => 1);
    expect(() => store.transaction(() => 2)).toThrow('bypass');
    expect(() => store.transaction(() => store.close())).toThrow('bypass');
    await waiting;
    await expect(
      store.write((s) => {
        s.run("INSERT INTO records VALUES (9, 'async')");
        return Promise.resolve();
      }),
    ).rejects.toThrow('synchronous');
    expect(
      store.read((s) => s.get('SELECT id FROM records WHERE id = 9')),
    ).toBeUndefined();
  } finally {
    store.close();
  }
});

test('shutdown rejects waiting writes, checkpoints committed state, and reopens without replay', async ({
  sqlite,
}) => {
  let store = new SqliteStore(sqlite.databasePath);
  store.transaction((s) =>
    s.run('CREATE TABLE records (id INTEGER PRIMARY KEY, body TEXT)'),
  );
  let called = false;
  const waiting = store.write(() => {
    called = true;
  });
  expect(store.close()?.busy).toBe(0);
  await expect(waiting).rejects.toThrow('shutting down');
  expect(called).toBe(false);
  await expect(store.write(() => 1)).rejects.toThrow('closed');
  expect(store.close()).toBeUndefined();
  store = new SqliteStore(sqlite.databasePath);
  expect(store.read((s) => s.all('SELECT * FROM records'))).toEqual([]);
  store.close();
});

test('busy wait admits a released competing writer without replay and fails bounded contention before callback', async ({
  sqlite,
}) => {
  const store = new SqliteStore(sqlite.databasePath);
  const process = child(sqlite.databasePath, 'lock');
  try {
    await once(process, 'message', { signal: AbortSignal.timeout(4000) });
    let calls = 0;
    await store.write(() => {
      calls++;
    });
    expect(calls).toBe(1);
    const competing = sqlite.open();
    competing.exec('BEGIN IMMEDIATE');
    const start = performance.now();
    await expect(
      store.write(() => {
        calls++;
      }),
    ).rejects.toThrow(/locked/);
    const elapsed = performance.now() - start;
    expect(elapsed).toBeGreaterThanOrEqual(sqliteBusyTimeoutMs - 30);
    expect(elapsed).toBeLessThan(2000);
    expect(calls).toBe(1);
    competing.exec('ROLLBACK');
    await store.write(() => {
      calls++;
    });
    expect(calls).toBe(2);
  } finally {
    process.kill();
    store.close();
  }
});

test('forced process termination preserves committed WAL content and discards spilled uncommitted writes', async ({
  sqlite,
}) => {
  const initial = new SqliteStore(sqlite.databasePath);
  initial.transaction((s) =>
    s.run('CREATE TABLE records (id INTEGER PRIMARY KEY, body TEXT)'),
  );
  initial.close();
  const process = child(sqlite.databasePath, 'interrupt');
  try {
    expect(
      await once(process, 'message', { signal: AbortSignal.timeout(4000) }),
    ).toEqual(['writing', undefined]);
    expect(statSync(`${sqlite.databasePath}-wal`).size).toBeGreaterThan(
      2_000_000,
    );
    const stopped = once(process, 'exit');
    process.kill();
    await stopped;
    const recovered = new SqliteStore(sqlite.databasePath);
    try {
      expect(recovered.read((s) => s.all('SELECT * FROM records'))).toEqual([
        { id: 1, body: 'committed' },
      ]);
      recovered.transaction((s) =>
        s.run("INSERT INTO records VALUES (2, 'recovered')"),
      );
      expect(recovered.checkpoint('TRUNCATE').busy).toBe(0);
    } finally {
      recovered.close();
    }
    const raw = sqlite.open({ readonly: true });
    expect(raw.pragma('integrity_check', { simple: true })).toBe('ok');
    expect(raw.prepare('SELECT count(*) AS n FROM records').get()).toEqual({
      n: 2,
    });
  } finally {
    process.kill();
  }
});

test('rejects UNC storage before creating a database', () => {
  expect(() => new SqliteStore('//server/share/ariadne.sqlite')).toThrow(
    'local storage',
  );
});
