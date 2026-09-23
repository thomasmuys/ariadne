import Database from 'better-sqlite3';
import { copyFileSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect } from 'vitest';
import { sqliteTest as test } from './fixtures/sqlite.ts';
import { SqliteStore } from '../src/service/infrastructure/sqlite-store.ts';
import {
  encodeContentItem,
  parseEditorDocument,
  parseItemId,
  plainText,
} from '../src/service/modules/content/index.ts';
import { SqliteContentReader } from '../src/service/modules/content/infrastructure/index.ts';

const prior = readFileSync(
  resolve('fixtures/primary-sqlite/version-3.sql'),
  'utf8',
);
const id = parseItemId('87ef915e-06fc-4d13-8f50-4c66b724ce74');
const target = parseItemId('a91fc68e-bd27-4f55-915b-598f4f92aa17');
function seed(path: string) {
  const database = new Database(path);
  database.exec(prior);
  database.close();
}
function backup(root: string) {
  const folder = readdirSync(root).find((name) =>
    name.startsWith('pre-upgrade-v3-'),
  );
  if (!folder) throw new Error('Missing v3 backup');
  return join(root, folder, 'ariadne.sqlite');
}

test('saves and reopens a structured note with formatting, table and stable item reference', async ({
  sqlite,
}) => {
  const editor = parseEditorDocument({
    formatVersion: 1,
    document: {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Bold', marks: [{ type: 'bold' }] },
            { type: 'text', text: ' ' },
            {
              type: 'itemReference',
              attrs: { itemId: target, label: 'Target' },
            },
          ],
        },
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                {
                  type: 'tableCell',
                  content: [
                    {
                      type: 'paragraph',
                      content: [{ type: 'text', text: 'Cell' }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  });
  const record = encodeContentItem({
    id,
    title: 'Structured',
    createdAt: '2026-09-21T10:00:00.000Z',
    updatedAt: '2026-09-21T10:00:00.000Z',
    type: 'note',
    payloadVersion: 2,
    payload: { editor },
  });
  let store = new SqliteStore(sqlite.databasePath);
  await store.write((session) =>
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
    ),
  );
  store.close();
  store = new SqliteStore(sqlite.databasePath);
  const read = store.read((session) =>
    new SqliteContentReader(session).find(id),
  );
  expect(read?.status).toBe('ready');
  if (read?.status !== 'ready' || read.item.type !== 'note')
    throw new Error('Missing saved note');
  expect(read.item.payload.editor).toEqual(editor);
  expect(
    read.item.payload.editor.document.content?.[0]?.content?.[2]?.attrs?.itemId,
  ).toBe(target);
  expect(plainText(read.item.payload.editor)).toBe('Bold Target\nCell');
  expect(
    store.read((session) =>
      session.get('SELECT payload_json FROM content_items WHERE id = ?', [id]),
    ),
  ).toEqual({ payload_json: record.payloadJson });
  store.close();
});

test('upgrades released v3 notes to structured JSON, retains unknown rows and survives restart', ({
  sqlite,
}) => {
  seed(sqlite.databasePath);
  let store = new SqliteStore(sqlite.databasePath);
  expect(store.status().schemaVersion).toBe(10);
  const read = store.read((session) =>
    new SqliteContentReader(session).find(id),
  );
  expect(read?.status).toBe('ready');
  if (read?.status !== 'ready' || read.item.type !== 'note')
    throw new Error('Missing migrated note');
  expect(read.item.payloadVersion).toBe(2);
  expect(plainText(read.item.payload.editor)).toBe(
    'First line\nSecond line 😀',
  );
  expect(
    store.read((s) =>
      s.all(
        "SELECT type, payload_version, payload_json FROM content_items WHERE type <> 'note' OR payload_version = 9 ORDER BY type",
      ),
    ),
  ).toEqual([
    { type: 'note', payload_version: 9, payload_json: '{ "future": [1,2] }' },
    {
      type: 'source',
      payload_version: 1,
      payload_json: '{ "url": "https://example.org" }',
    },
  ]);
  store.close();
  store = new SqliteStore(sqlite.databasePath);
  expect(store.read((s) => new SqliteContentReader(s).find(id)?.status)).toBe(
    'ready',
  );
  store.close();
  const saved = new Database(backup(sqlite.root), { readonly: true });
  expect(saved.pragma('user_version', { simple: true })).toBe(3);
  expect(
    saved
      .prepare(
        'SELECT payload_version, payload_json FROM content_items WHERE id = ?',
      )
      .get(id),
  ).toEqual({
    payload_version: 1,
    payload_json: '{"text":"First line\\nSecond line 😀"}',
  });
  saved.close();
});

test('failed v3 migration rolls back every note and version marker, then repairs same file and restores backup separately', ({
  sqlite,
}) => {
  seed(sqlite.databasePath);
  const raw = new Database(sqlite.databasePath);
  raw.exec(
    "CREATE TRIGGER reject_note_upgrade BEFORE UPDATE ON content_items WHEN NEW.payload_version = 2 BEGIN SELECT RAISE(ABORT, 'injected note failure'); END",
  );
  raw.close();
  const before = readFileSync(sqlite.databasePath);
  expect(() => new SqliteStore(sqlite.databasePath)).toThrow(
    'injected note failure',
  );
  expect(readFileSync(sqlite.databasePath)).toEqual(before);
  const saved = backup(sqlite.root);
  const savedDatabase = new Database(saved, { readonly: true });
  expect(savedDatabase.pragma('user_version', { simple: true })).toBe(3);
  savedDatabase.close();
  const savedBytes = readFileSync(saved);
  const repair = new Database(sqlite.databasePath);
  expect(repair.pragma('user_version', { simple: true })).toBe(3);
  expect(
    repair
      .prepare('SELECT payload_version FROM content_items WHERE id = ?')
      .get(id),
  ).toEqual({ payload_version: 1 });
  expect(
    repair.prepare('SELECT * FROM ariadne_migrations ORDER BY version').all(),
  ).toEqual([
    { version: 2, name: 'record-schema-migrations' },
    { version: 3, name: 'stable-typed-content' },
  ]);
  repair.exec('DROP TRIGGER reject_note_upgrade');
  repair.close();
  new SqliteStore(sqlite.databasePath).close();
  const recoveredFolder = join(sqlite.root, 'recovered');
  mkdirSync(recoveredFolder);
  const recoveredPath = join(recoveredFolder, 'ariadne.sqlite');
  copyFileSync(saved, recoveredPath);
  const recovered = new Database(recoveredPath);
  recovered.exec('DROP TRIGGER reject_note_upgrade');
  recovered.close();
  new SqliteStore(recoveredPath).close();
  expect(readFileSync(saved)).toEqual(savedBytes);
});

test('invalid old note aborts upgrade without converting valid notes', ({
  sqlite,
}) => {
  seed(sqlite.databasePath);
  const raw = new Database(sqlite.databasePath);
  raw
    .prepare('INSERT INTO content_items VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(
      'f98d5fa2-1f90-4e51-a7c7-dfbe6dcdf2fd',
      'Invalid old note',
      '2026-09-21T10:00:00.000Z',
      '2026-09-21T10:00:00.000Z',
      'note',
      1,
      '{"unexpected":"keep"}',
    );
  raw.close();
  const before = readFileSync(sqlite.databasePath);
  expect(() => new SqliteStore(sqlite.databasePath)).toThrow(
    'Cannot migrate invalid version 1 note',
  );
  expect(readFileSync(sqlite.databasePath)).toEqual(before);
  const old = new Database(sqlite.databasePath, { readonly: true });
  expect(old.pragma('user_version', { simple: true })).toBe(3);
  expect(
    old
      .prepare(
        "SELECT payload_version FROM content_items WHERE type = 'note' ORDER BY id",
      )
      .all(),
  ).toEqual([
    { payload_version: 1 },
    { payload_version: 9 },
    { payload_version: 1 },
  ]);
  old.close();
});
