import Database from 'better-sqlite3';
import { readFileSync, readdirSync, copyFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect } from 'vitest';
import { sqliteTest as test } from './fixtures/sqlite.ts';
import {
  SqliteStore,
  type SqliteWriteSession,
} from '../src/service/infrastructure/sqlite-store.ts';
import {
  parseItemId,
  encodeItemLink,
  decodeItemLink,
  encodeContentItem,
  type ContentRecord,
} from '../src/service/modules/content/index.ts';
import {
  SqliteContentReader,
  newItemId,
} from '../src/service/modules/content/infrastructure/index.ts';

const id = parseItemId('87ef915e-06fc-4d13-8f50-4c66b724ce74');
const source = encodeContentItem({
  id,
  title: 'Original',
  createdAt: '2026-09-21T10:00:00.000Z',
  updatedAt: '2026-09-21T10:00:00.000Z',
  type: 'source',
  payloadVersion: 1,
  payload: { url: 'https://example.org' },
});
function seed(session: SqliteWriteSession, record = source) {
  session.run(
    'INSERT INTO content_items (id, title, created_at, updated_at, type, payload_version, payload_json) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [
      record.id,
      record.title,
      record.createdAt,
      record.updatedAt,
      record.type,
      record.payloadVersion,
      record.payloadJson,
    ],
  );
}
const prior = readFileSync(
  resolve('fixtures/primary-sqlite/version-2.sql'),
  'utf8',
);
function snapshot(root: string) {
  const directory = readdirSync(root).find((name) =>
    name.startsWith('pre-upgrade-v2-'),
  );
  if (!directory) throw new Error('Missing version 2 backup');
  return join(root, directory, 'ariadne.sqlite');
}

test('rename and external reorganization keep the same durable link across restart', async ({
  sqlite,
}) => {
  let store = new SqliteStore(sqlite.databasePath);
  const link = encodeItemLink(id);
  await store.write((session) => {
    seed(session);
    // Synthetic consuming module: real membership rules arrive in #21–#23.
    session.run(
      'CREATE TABLE synthetic_memberships (context TEXT NOT NULL, item_id TEXT NOT NULL REFERENCES content_items(id), PRIMARY KEY (context, item_id)) STRICT',
    );
    session.run('INSERT INTO synthetic_memberships VALUES (?, ?)', [
      'first',
      id,
    ]);
  });
  await store.write((session) => {
    session.run(
      'UPDATE content_items SET title = ?, updated_at = ? WHERE id = ?',
      ['Renamed', '2026-09-21T11:00:00.000Z', id],
    );
    session.run(
      'UPDATE synthetic_memberships SET context = ? WHERE item_id = ?',
      ['second', id],
    );
  });
  store.close();
  store = new SqliteStore(sqlite.databasePath);
  try {
    const item = store.read((session) =>
      new SqliteContentReader(session).find(decodeItemLink(link)),
    );
    expect(item?.status).toBe('ready');
    if (item?.status === 'ready')
      expect(item.item).toMatchObject({ id, title: 'Renamed', type: 'source' });
    expect(
      store.read((s) => s.all('SELECT * FROM synthetic_memberships')),
    ).toEqual([{ context: 'second', item_id: id }]);
    expect(
      store.read((s) => new SqliteContentReader(s).find(newItemId())),
    ).toBeUndefined();
    const reader = store.read((s) => new SqliteContentReader(s));
    expect(() => reader.find(id)).toThrow('session has expired');
  } finally {
    store.close();
  }
});

test('SQLite rejects duplicate, malformed and changed IDs, permits equal titles and rolls back partial writes', async ({
  sqlite,
}) => {
  const store = new SqliteStore(sqlite.databasePath);
  try {
    await store.write((s) => {
      seed(s);
      seed(s, { ...source, id: newItemId() });
    });
    await expect(
      store.write((s) => {
        seed(s);
      }),
    ).rejects.toThrow(/UNIQUE/);
    for (const malformed of [
      'title',
      id.toUpperCase(),
      id.replace('-4d13-', '-1d13-'),
    ])
      await expect(
        store.write((s) => {
          seed(s, { ...source, id: malformed });
        }),
      ).rejects.toThrow(/CHECK/);
    await expect(
      store.write((s) => {
        s.run('UPDATE content_items SET title = ? WHERE id = ?', [
          'Must roll back',
          id,
        ]);
        s.run('UPDATE content_items SET id = ? WHERE id = ?', [
          newItemId(),
          id,
        ]);
      }),
    ).rejects.toThrow('identity is immutable');
    expect(
      store.read((s) => s.get('SELECT count(*) AS count FROM content_items')),
    ).toEqual({ count: 2 });
    expect(
      store.read((s) =>
        s.get('SELECT title FROM content_items WHERE id = ?', [id]),
      ),
    ).toEqual({ title: 'Original' });
  } finally {
    store.close();
  }
});

test('future payloads and invalid known payloads stay untouched across read, checkpoint and restart', async ({
  sqlite,
}) => {
  let store = new SqliteStore(sqlite.databasePath);
  const records: ContentRecord[] = [
    {
      ...source,
      payloadVersion: 9,
      payloadJson: '{ "future" : { "keep": [1,2] } }',
    },
    { ...source, id: newItemId(), type: 'future-type' },
    { ...source, id: newItemId(), payloadJson: '{ "url" : 4 }' },
  ];
  await store.write((s) => {
    for (const record of records) seed(s, record);
  });
  store.close();
  store = new SqliteStore(sqlite.databasePath);
  try {
    for (const record of records) {
      const result = store.read((s) =>
        new SqliteContentReader(s).find(parseItemId(record.id)),
      );
      expect(result?.status).toBe(
        record.payloadVersion === 1 && record.type === 'source'
          ? 'invalid'
          : 'unsupported',
      );
      if (result && result.status !== 'ready')
        expect(result.record).toEqual(record);
      expect(
        store.read((s) =>
          s.get('SELECT payload_json FROM content_items WHERE id = ?', [
            record.id,
          ]),
        ),
      ).toEqual({ payload_json: record.payloadJson });
    }
  } finally {
    store.close();
  }
});

test('upgrades released v2 fixture with retained data and a recoverable untouched backup', ({
  sqlite,
}) => {
  const raw = sqlite.open();
  raw.exec(prior);
  raw.close();
  const store = new SqliteStore(sqlite.databasePath);
  expect(store.status().schemaVersion).toBe(11);
  expect(store.read((s) => s.all('SELECT * FROM retained_content'))).toEqual([
    { id: 'stable-two', body: 'retained version two content' },
  ]);
  store.close();
  const saved = snapshot(sqlite.root);
  const bytes = readFileSync(saved);
  const backup = new Database(saved, { readonly: true });
  expect(backup.pragma('user_version', { simple: true })).toBe(2);
  expect(
    backup
      .prepare("SELECT name FROM sqlite_schema WHERE name = 'content_items'")
      .all(),
  ).toEqual([]);
  backup.close();
  const recoveredRoot = join(sqlite.root, 'recovered');
  mkdirSync(recoveredRoot);
  const recoveredPath = join(recoveredRoot, 'ariadne.sqlite');
  copyFileSync(saved, recoveredPath);
  const recovered = new SqliteStore(recoveredPath);
  expect(
    recovered.read((s) => s.all('SELECT * FROM retained_content')),
  ).toEqual([{ id: 'stable-two', body: 'retained version two content' }]);
  recovered.close();
  expect(readFileSync(saved)).toEqual(bytes);
});

test('failed v2 to v3 upgrade preserves the old file and backup, then repairs on the same file', ({
  sqlite,
}) => {
  const raw = sqlite.open();
  raw.exec(prior);
  raw.exec(
    "CREATE TRIGGER reject_v3 BEFORE UPDATE ON ariadne_schema WHEN NEW.version = 3 BEGIN SELECT RAISE(ABORT, 'injected v3 failure'); END",
  );
  raw.close();
  const bytes = readFileSync(sqlite.databasePath);
  expect(() => new SqliteStore(sqlite.databasePath)).toThrow(
    'injected v3 failure',
  );
  expect(readFileSync(sqlite.databasePath)).toEqual(bytes);
  const backup = new Database(snapshot(sqlite.root), { readonly: true });
  expect(backup.pragma('user_version', { simple: true })).toBe(2);
  backup.close();
  const repair = sqlite.open();
  expect(
    repair
      .prepare(
        "SELECT name FROM sqlite_schema WHERE name IN ('content_items', 'content_identity_is_immutable')",
      )
      .all(),
  ).toEqual([]);
  expect(repair.prepare('SELECT * FROM ariadne_migrations').all()).toEqual([
    { version: 2, name: 'record-schema-migrations' },
  ]);
  repair.exec('DROP TRIGGER reject_v3');
  repair.close();
  new SqliteStore(sqlite.databasePath).close();
  const reopened = sqlite.open();
  expect(reopened.pragma('user_version', { simple: true })).toBe(11);
  expect(reopened.prepare('SELECT * FROM retained_content').all()).toHaveLength(
    1,
  );
});
