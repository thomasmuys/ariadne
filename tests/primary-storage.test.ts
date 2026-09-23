import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect } from 'vitest';
import { sqliteTest as test } from './fixtures/sqlite.ts';
import { BackgroundService } from '../src/service/index.ts';
import { SqliteStore } from '../src/service/infrastructure/sqlite-store.ts';
import type { SqliteWriteSession } from '../src/service/infrastructure/sqlite-store.ts';

function schema(store: SqliteStore): void {
  store.transaction((session) => {
    session.run(
      'CREATE TABLE current (id TEXT PRIMARY KEY, body TEXT NOT NULL) STRICT',
    );
    session.run(
      'CREATE TABLE revisions (id INTEGER PRIMARY KEY, item_id TEXT NOT NULL REFERENCES current(id), body TEXT NOT NULL) STRICT',
    );
  });
}

test('commits related writes, rolls back partial writes and deferred commit failure, reopens the same data', ({
  sqlite,
}) => {
  let store = new SqliteStore(sqlite.databasePath);
  try {
    schema(store);
    expect(store.status()).toEqual({ schemaVersion: 11, foreignKeys: true });
    store.transaction((session) => {
      session.run('INSERT INTO current VALUES (?, ?)', ['one', 'accepted']);
      session.run('INSERT INTO revisions VALUES (?, ?, ?)', [
        1,
        'one',
        'accepted',
      ]);
    });
    expect(() => {
      store.transaction((session) => {
        session.run('UPDATE current SET body = ?', ['partial']);
        session.run('INSERT INTO revisions VALUES (?, ?, ?)', [
          2,
          'missing',
          'invalid',
        ]);
      });
    }).toThrow(/FOREIGN KEY/);
    expect(() =>
      store.transaction((session) => {
        session.run('UPDATE current SET body = ?', ['partial']);
        throw new Error('domain failure');
      }),
    ).toThrow('domain failure');
    store.transaction((session) =>
      session.run(
        'CREATE TABLE deferred (parent TEXT REFERENCES current(id) DEFERRABLE INITIALLY DEFERRED) STRICT',
      ),
    );
    expect(() => {
      store.transaction((session) => {
        session.run('UPDATE current SET body = ?', ['partial']);
        session.run('INSERT INTO deferred VALUES (?)', ['missing']);
      });
    }).toThrow(/FOREIGN KEY/);
    store.close();
    store.close();
    expect(() => store.read((session) => session.get('SELECT 1'))).toThrow(
      'closed',
    );
    expect(() => store.status()).toThrow('closed');
    store = new SqliteStore(sqlite.databasePath);
    expect(
      store.read((session) => session.all('SELECT * FROM current')),
    ).toEqual([{ id: 'one', body: 'accepted' }]);
    expect(
      store.read((session) => session.all('SELECT * FROM revisions')),
    ).toEqual([{ id: 1, item_id: 'one', body: 'accepted' }]);
    expect(
      store.read((session) => session.all('SELECT * FROM deferred')),
    ).toEqual([]);
    expect(() =>
      store.transaction((session) => session.run('DELETE FROM current')),
    ).toThrow(/FOREIGN KEY/);
  } finally {
    store.close();
  }
});

for (const policy of ['statement', 'schema']) {
  for (const outcome of ['return', 'throw']) {
    test(`rejects continuation after ${policy} rollback conflict and callback ${outcome}`, ({
      sqlite,
    }) => {
      let store = new SqliteStore(sqlite.databasePath);
      try {
        store.transaction((session) => {
          session.run(
            `CREATE TABLE records (id INTEGER PRIMARY KEY${policy === 'schema' ? ' ON CONFLICT ROLLBACK' : ''}, body TEXT)`,
          );
          session.run('INSERT INTO records VALUES (0, ?)', ['retained']);
        });
        expect(() =>
          store.transaction((session) => {
            session.run('INSERT INTO records VALUES (1, ?)', ['rolled back']);
            expect(() =>
              session.run(
                `INSERT ${policy === 'statement' ? 'OR ROLLBACK ' : ''}INTO records VALUES (1, ?)`,
                ['duplicate'],
              ),
            ).toThrow(/UNIQUE/);
            expect(() =>
              session.run('INSERT INTO records VALUES (2, ?)', [
                'must not autocommit',
              ]),
            ).toThrow('transaction has ended');
            expect(() => session.get('SELECT * FROM records')).toThrow(
              'transaction has ended',
            );
            expect(() => session.all('SELECT * FROM records')).toThrow(
              'transaction has ended',
            );
            if (outcome === 'throw') throw new Error('later domain failure');
            return 'must not report success';
          }),
        ).toThrow(
          outcome === 'throw'
            ? 'later domain failure'
            : 'transaction has ended',
        );
        store.close();
        store = new SqliteStore(sqlite.databasePath);
        expect(
          store.read((session) => session.all('SELECT * FROM records')),
        ).toEqual([{ id: 0, body: 'retained' }]);
        store.transaction((session) =>
          session.run('INSERT INTO records VALUES (3, ?)', ['recovered']),
        );
        store.close();
        store = new SqliteStore(sqlite.databasePath);
        expect(
          store.read((session) =>
            session.all('SELECT * FROM records ORDER BY id'),
          ),
        ).toEqual([
          { id: 0, body: 'retained' },
          { id: 3, body: 'recovered' },
        ]);
      } finally {
        store.close();
      }
    });
  }
}
test('scopes access, rejects asynchronous and nested transactions, and keeps read access read-only', ({
  sqlite,
}) => {
  const store = new SqliteStore(sqlite.databasePath);
  try {
    schema(store);
    let escaped: SqliteWriteSession | undefined;
    store.transaction((session) => {
      escaped = session;
    });
    expect(() =>
      escaped?.run('INSERT INTO current VALUES (?, ?)', ['escaped', 'x']),
    ).toThrow('expired');
    expect(() =>
      store.transaction((session) => {
        session.run('INSERT INTO current VALUES (?, ?)', ['async', 'x']);
        return Promise.resolve();
      }),
    ).toThrow('synchronous');
    expect(() => store.read(() => Promise.resolve())).toThrow('synchronous');
    expect(() => store.transaction(() => store.transaction(() => 1))).toThrow(
      'Nested',
    );
    expect(() => {
      store.transaction(() => {
        store.close();
      });
    }).toThrow('active transaction');
    for (const sql of [
      'COMMIT',
      'ROLLBACK',
      'PRAGMA foreign_keys = OFF',
      'ATTACH DATABASE ":memory:" AS other',
    ]) {
      expect(() => store.transaction((session) => session.run(sql))).toThrow(
        'repository write',
      );
      expect(() => store.read((session) => session.get(sql))).toThrow(
        'repository read',
      );
    }
    expect(() =>
      store.read((session) =>
        session.get('WITH x AS (SELECT 1) DELETE FROM current RETURNING *'),
      ),
    ).toThrow('cannot write');
    expect(() =>
      store.transaction((session) =>
        session.run('INSERT INTO current VALUES (1, 1); COMMIT;'),
      ),
    ).toThrow();
    expect(
      store.read((session) => session.all('SELECT * FROM current')),
    ).toEqual([]);
  } finally {
    store.close();
  }
});

test('rejects connection failures, malformed files, unrelated schemas and incompatible metadata without replacement', ({
  sqlite,
}) => {
  expect(() => new SqliteStore('relative.sqlite')).toThrow('absolute');
  expect(() => new SqliteStore(sqlite.root)).toThrow();
  expect(
    () => new SqliteStore(join(sqlite.root, 'missing', 'database.sqlite')),
  ).toThrow();
  writeFileSync(sqlite.databasePath, 'retained non-database original');
  expect(() => new SqliteStore(sqlite.databasePath)).toThrow();
  expect(readFileSync(sqlite.databasePath, 'utf8')).toBe(
    'retained non-database original',
  );
});

for (const kind of [
  'unrelated',
  'similar-internal-name',
  'future',
  'wrong-owner',
  'missing-row',
  'wrong-row',
  'extra-row',
])
  test('preserves rejected database bytes: ' + kind, ({ sqlite }) => {
    if (kind !== 'unrelated' && kind !== 'similar-internal-name')
      new SqliteStore(sqlite.databasePath).close();
    const raw = sqlite.open();
    if (kind === 'unrelated')
      raw.exec(
        "CREATE TABLE retained (body TEXT); INSERT INTO retained VALUES ('original');",
      );
    if (kind === 'similar-internal-name')
      raw.exec(
        "CREATE TABLE sqliteBackup (body TEXT); INSERT INTO sqliteBackup VALUES ('original');",
      );
    if (kind === 'future') raw.pragma('user_version = 12');
    if (kind === 'wrong-owner') raw.pragma('application_id = 5');
    if (kind === 'missing-row') raw.exec('DELETE FROM ariadne_schema');
    if (kind === 'wrong-row') raw.exec('UPDATE ariadne_schema SET version = 3');
    if (kind === 'extra-row')
      raw.exec(
        'DROP TABLE ariadne_schema; CREATE TABLE ariadne_schema(singleton, version); INSERT INTO ariadne_schema VALUES (1, 1), (2, 1)',
      );
    raw.close();
    const before = readFileSync(sqlite.databasePath);
    expect(() => new SqliteStore(sqlite.databasePath)).toThrow();
    expect(readFileSync(sqlite.databasePath)).toEqual(before);
    const reopened = sqlite.open({ readonly: true });
    expect(reopened.pragma('integrity_check', { simple: true })).toBe('ok');
  });

test('lock failure rolls back writes and releases its connection for a later open', ({
  sqlite,
}) => {
  const store = new SqliteStore(sqlite.databasePath);
  const competing = sqlite.open();
  try {
    schema(store);
    competing.exec('BEGIN IMMEDIATE');
    expect(() =>
      store.transaction((session) =>
        session.run('INSERT INTO current VALUES (?, ?)', ['one', 'blocked']),
      ),
    ).toThrow(/locked/);
    competing.exec('ROLLBACK');
    store.transaction((session) =>
      session.run('INSERT INTO current VALUES (?, ?)', ['one', 'committed']),
    );
  } finally {
    store.close();
  }
});

test('retains committed rows across actual process exit and reopen', ({
  sqlite,
}) => {
  const url = pathToFileURL(
    resolve('src/service/infrastructure/sqlite-store.ts'),
  ).href;
  for (const phase of ['create', 'reopen']) {
    const code = `import { SqliteStore } from ${JSON.stringify(url)};
      const store = new SqliteStore(${JSON.stringify(sqlite.databasePath)});
      try {
        ${phase === 'create' ? "store.transaction(s => { s.run('CREATE TABLE persisted (body TEXT) STRICT'); s.run('INSERT INTO persisted VALUES (?)', ['durable']); });" : ''}
        console.log(JSON.stringify(store.read(s => s.all('SELECT * FROM persisted'))));
      } finally { store.close(); }`;
    const result = spawnSync(
      process.execPath,
      ['--input-type=module', '--eval', code],
      { encoding: 'utf8', windowsHide: true, timeout: 10_000 },
    );
    expect(result.error).toBeUndefined();
    expect(result.status, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual([{ body: 'durable' }]);
  }
});

test('owned worker opens, reports and closes primary storage; a new worker reopens it', async ({
  sqlite,
}) => {
  for (let index = 0; index < 2; index++) {
    const service = new BackgroundService(
      pathToFileURL(resolve('src/service/worker.ts')),
      sqlite.databasePath,
    );
    try {
      expect(await service.submit({ kind: 'storage-status' }).result).toEqual({
        ok: true,
        value: { schemaVersion: 11, foreignKeys: true },
      });
    } finally {
      await service.shutdown();
    }
  }
  const raw = sqlite.open();
  expect(raw.pragma('user_version', { simple: true })).toBe(11);
  expect(raw.prepare('SELECT * FROM ariadne_schema').all()).toEqual([
    { singleton: 1, version: 11 },
  ]);
});

test('worker connection failure is structured, sanitized and never resets the database', async ({
  sqlite,
}) => {
  writeFileSync(sqlite.databasePath, 'keep original');
  const service = new BackgroundService(
    pathToFileURL(resolve('src/service/worker.ts')),
    sqlite.databasePath,
  );
  try {
    const result = await service.submit({ kind: 'storage-status' }).result;
    expect(result).toMatchObject({
      ok: false,
      error: { code: 'worker-failed' },
    });
    expect(JSON.stringify(result)).not.toContain(sqlite.root);
    expect(readFileSync(sqlite.databasePath, 'utf8')).toBe('keep original');
  } finally {
    await service.shutdown();
  }
});
