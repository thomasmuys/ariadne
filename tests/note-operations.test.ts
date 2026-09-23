import { createHash, randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { copyFileSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { expect, test } from 'vitest';
import { sqliteTest } from './fixtures/sqlite.ts';
import { SqliteStore } from '../src/service/infrastructure/sqlite-store.ts';
import {
  createNoteOperations,
  documentFromPlainText,
} from '../src/service/modules/content/index.ts';
import type {
  NotePersistence,
  NoteWrite,
} from '../src/service/modules/content/index.ts';
import { SqliteNoteRepository } from '../src/service/modules/content/infrastructure/index.ts';

function operations(store: SqliteStore) {
  return createNoteOperations(new SqliteNoteRepository(store), {
    actor: 'local:owner',
    authorship: {
      kind: 'human',
      identity: 'local:owner',
      externalSessionId: null,
    },
    now: () => '2026-09-22T10:00:00.000Z',
    uuid: randomUUID,
    fingerprint: (value) => createHash('sha256').update(value).digest('hex'),
  });
}
function saved(result: NoteWrite) {
  if (result.status !== 'saved')
    throw new Error(`Expected save, got ${result.status}`);
  return result;
}
function create(store: SqliteStore, key = 'create-1') {
  return saved(
    operations(store).execute({
      kind: 'create',
      expectedRevision: 0,
      idempotencyKey: key,
      title: 'First',
      editor: documentFromPlainText('Hello'),
    }),
  );
}
function counts(store: SqliteStore) {
  return store.read((session) =>
    Object.fromEntries(
      [
        'content_items',
        'note_heads',
        'note_change_sets',
        'note_revisions',
        'note_receipts',
        'note_outbox',
      ].map((table) => [
        table,
        session.get(`SELECT count(*) AS total FROM ${table}`),
      ]),
    ),
  );
}

sqliteTest(
  'creates, edits, reopens and replays a lost response without another accepted event',
  ({ sqlite }) => {
    let store = new SqliteStore(sqlite.databasePath);
    const first = create(store);
    const command = {
      kind: 'save',
      itemId: first.note.itemId,
      expectedRevision: 1,
      idempotencyKey: 'save-1',
      title: 'Changed',
      editor: documentFromPlainText('Durable content'),
    };
    const second = saved(operations(store).execute(command));
    expect(second.note.revision).toBe(2);
    const before = counts(store);
    store.close();
    store = new SqliteStore(sqlite.databasePath);
    const replay = operations(store).execute(command);
    expect(replay).toEqual({ ...second, status: 'replayed' });
    expect(counts(store)).toEqual(before);
    expect(operations(store).read(first.note.itemId)).toEqual({
      status: 'ready',
      note: second.note,
    });
    expect(operations(store).notifications(0)).toEqual([
      { sequence: first.sequence, itemId: first.note.itemId, revision: 1 },
      { sequence: second.sequence, itemId: first.note.itemId, revision: 2 },
    ]);
    store.close();
  },
);

sqliteTest('saves and reopens an emptied note body', ({ sqlite }) => {
  const store = new SqliteStore(sqlite.databasePath);
  const first = create(store);
  const cleared = {
    formatVersion: 1,
    document: { type: 'doc', content: [{ type: 'paragraph' }] },
  } as const;
  const second = saved(
    operations(store).execute({
      kind: 'save',
      itemId: first.note.itemId,
      expectedRevision: 1,
      idempotencyKey: 'clear-body',
      title: 'First',
      editor: cleared,
    }),
  );
  expect(second.note.revision).toBe(2);
  expect(second.note.editor.document.content?.[0]?.content).toEqual([]);
  expect(operations(store).read(first.note.itemId)).toEqual({
    status: 'ready',
    note: second.note,
  });
  store.close();
});

sqliteTest(
  'scopes retry keys and rejects changed bodies before accepting a stale writer',
  ({ sqlite }) => {
    const a = new SqliteStore(sqlite.databasePath);
    const first = create(a);
    const b = new SqliteStore(sqlite.databasePath);
    const writerA = operations(a);
    const writerB = operations(b);
    const command = {
      kind: 'save',
      itemId: first.note.itemId,
      expectedRevision: 1,
      idempotencyKey: 'writer-a',
      title: 'Winner',
      editor: documentFromPlainText('Winner text'),
    };
    const winner = saved(writerA.execute(command));
    const before = counts(a);
    expect(
      writerB.execute({
        ...command,
        idempotencyKey: 'writer-b',
        title: 'Loser',
      }),
    ).toEqual({
      status: 'conflict',
      base: first.note,
      current: winner.note,
    });
    expect(
      writerB.execute({ ...command, title: 'Changed retry' }),
    ).toMatchObject({ status: 'invalid' });
    expect(counts(a)).toEqual(before);
    a.close();
    b.close();
  },
);

sqliteTest(
  'rolls back every accepted record when a write stage fails',
  ({ sqlite }) => {
    let store = new SqliteStore(sqlite.databasePath);
    const first = create(store);
    store.close();
    for (const [table, action] of [
      ['content_items', 'UPDATE'],
      ['note_heads', 'UPDATE'],
      ['note_change_sets', 'INSERT'],
      ['note_revisions', 'INSERT'],
      ['note_outbox', 'INSERT'],
      ['note_receipts', 'INSERT'],
    ] as const) {
      const database = new Database(sqlite.databasePath);
      database.exec(`CREATE TRIGGER fail_stage BEFORE ${action} ON ${table}
      BEGIN SELECT RAISE(ABORT, 'injected note failure'); END`);
      database.close();
      store = new SqliteStore(sqlite.databasePath);
      const before = counts(store);
      expect(() =>
        operations(store).execute({
          kind: 'save',
          itemId: first.note.itemId,
          expectedRevision: 1,
          idempotencyKey: `fail-${table}`,
          title: 'Should roll back',
          editor: documentFromPlainText('No partial state'),
        }),
      ).toThrow('injected note failure');
      expect(counts(store)).toEqual(before);
      expect(operations(store).read(first.note.itemId)).toEqual({
        status: 'ready',
        note: first.note,
      });
      store.close();
      const repair = new Database(sqlite.databasePath);
      repair.exec('DROP TRIGGER fail_stage');
      repair.close();
    }
  },
);

sqliteTest(
  'rejects resource and reference submissions without changing the database',
  ({ sqlite }) => {
    const store = new SqliteStore(sqlite.databasePath);
    const before = counts(store);
    const note = documentFromPlainText('safe');
    expect(
      operations(store).execute({
        kind: 'create',
        expectedRevision: 0,
        idempotencyKey: 'extra',
        title: 'Invalid',
        editor: note,
        path: 'C:/secret',
      }),
    ).toMatchObject({ status: 'invalid' });
    expect(
      operations(store).execute({
        kind: 'create',
        expectedRevision: 0,
        idempotencyKey: 'reference',
        title: 'Invalid',
        editor: {
          formatVersion: 1,
          document: {
            type: 'doc',
            content: [
              {
                type: 'paragraph',
                content: [
                  {
                    type: 'itemReference',
                    attrs: { itemId: randomUUID(), label: 'Ref' },
                  },
                ],
              },
            ],
          },
        },
      }),
    ).toMatchObject({ status: 'invalid' });
    expect(counts(store)).toEqual(before);
    store.close();
  },
);

test('a storage read error remains visible instead of appearing as a missing note', () => {
  const persistence = {
    read: () => {
      throw new Error('I/O failure');
    },
    list: () => [],
    notifications: () => [],
    write: () => {
      throw new Error('unused');
    },
  } as unknown as NotePersistence;
  const notes = createNoteOperations(persistence, {
    actor: 'local:owner',
    authorship: {
      kind: 'human',
      identity: 'local:owner',
      externalSessionId: null,
    },
    now: () => '',
    uuid: randomUUID,
    fingerprint: (value) => value,
  });
  expect(notes.read(randomUUID())).toMatchObject({ status: 'retryable' });
  expect(notes.read('invalid')).toMatchObject({
    status: 'invalid',
    fieldErrors: [{ path: 'itemId' }],
  });
});

sqliteTest(
  'rejects malformed, oversized, deep, and cyclic note commands before any durable effect',
  ({ sqlite }) => {
    const store = new SqliteStore(sqlite.databasePath);
    const notes = operations(store);
    const before = counts(store);
    const basic = {
      kind: 'create',
      expectedRevision: 0,
      idempotencyKey: 'adversarial',
      title: 'Safe',
      editor: documentFromPlainText('Safe'),
    };
    let deep: Record<string, unknown> = { type: 'text', text: 'x' };
    for (let index = 0; index < 100; index++)
      deep = { type: 'paragraph', content: [deep] };
    const cyclic: Record<string, unknown> = { type: 'doc' };
    cyclic.content = [cyclic];
    for (const invalid of [
      { ...basic, itemId: randomUUID() },
      { ...basic, idempotencyKey: 'secret/path' },
      { ...basic, title: 'x'.repeat(201) },
      { ...basic, editor: documentFromPlainText('x'.repeat(2_000_001)) },
      { ...basic, editor: { formatVersion: 1, document: deep } },
      { ...basic, editor: { formatVersion: 1, document: cyclic } },
      { ...basic, kind: 'save', itemId: 'bad', expectedRevision: 1 },
    ]) {
      const result = notes.execute(invalid);
      expect(result).toMatchObject({
        status: 'invalid',
        reason: 'Invalid note command',
      });
      if (result.status === 'invalid') {
        expect(result.fieldErrors?.length).toBeGreaterThan(0);
        expect(JSON.stringify(result.fieldErrors)).not.toContain('secret/path');
      }
      expect(counts(store)).toEqual(before);
    }
    store.close();
  },
);

sqliteTest(
  'keeps an unsupported raw editor record readable as a bounded status beside ready notes',
  async ({ sqlite }) => {
    const store = new SqliteStore(sqlite.databasePath);
    const old = create(store, 'old');
    const ready = create(store, 'ready');
    const raw = JSON.stringify({
      editor: {
        formatVersion: 1,
        document: {
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [{ type: 'future-' + 'x'.repeat(600) }],
            },
          ],
        },
      },
    });
    await store.write((session) =>
      session.run('UPDATE content_items SET payload_json = ? WHERE id = ?', [
        raw,
        old.note.itemId,
      ]),
    );
    const before = store.read((session) =>
      session.get('SELECT payload_json FROM content_items WHERE id = ?', [
        old.note.itemId,
      ]),
    );
    expect(before).toEqual({ payload_json: raw });
    const unsupported = operations(store).read(old.note.itemId);
    expect(unsupported).toMatchObject({ status: 'unsupported' });
    if (unsupported.status === 'unsupported')
      expect(unsupported.reason.length).toBeLessThan(512);
    const listed = operations(store).list();
    expect(
      listed.some(
        (entry) =>
          entry.status === 'unsupported' && entry.itemId === old.note.itemId,
      ),
    ).toBe(true);
    expect(
      listed.some(
        (entry) =>
          entry.status === 'ready' && entry.note.itemId === ready.note.itemId,
      ),
    ).toBe(true);
    expect(
      store.read((session) =>
        session.get('SELECT payload_json FROM content_items WHERE id = ?', [
          old.note.itemId,
        ]),
      ),
    ).toEqual(before);
    store.close();
  },
);

const prior = readFileSync(
  resolve('fixtures/primary-sqlite/version-4.sql'),
  'utf8',
);
sqliteTest(
  'upgrades a released v4 file with a baseline, visible unsupported row and retained backup',
  ({ sqlite }) => {
    const raw = sqlite.open();
    raw.exec(prior);
    raw.close();
    let store = new SqliteStore(sqlite.databasePath);
    expect(store.status().schemaVersion).toBe(11);
    const rows = operations(store).list();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      status: 'ready',
      note: { title: 'Old note', revision: 1 },
    });
    expect(rows[1]).toMatchObject({
      status: 'unsupported',
      title: 'Future note',
    });
    expect(
      store.read((s) =>
        s.get('SELECT payload_json FROM content_items WHERE id = ?', [
          'a91fc68e-bd27-4f55-915b-598f4f92aa17',
        ]),
      ),
    ).toEqual({ payload_json: '{ "future": [1,2] }' });
    store.close();
    const folder = readdirSync(sqlite.root).find((name) =>
      name.startsWith('pre-upgrade-v4-'),
    );
    if (!folder) throw new Error('Missing v4 backup');
    const backup = join(sqlite.root, folder, 'ariadne.sqlite');
    const snapshot = new Database(backup, { readonly: true });
    expect(snapshot.pragma('user_version', { simple: true })).toBe(4);
    expect(
      snapshot
        .prepare(
          'SELECT id, title, payload_version, payload_json FROM content_items ORDER BY id',
        )
        .all(),
    ).toEqual([
      {
        id: '87ef915e-06fc-4d13-8f50-4c66b724ce74',
        title: 'Old note',
        payload_version: 2,
        payload_json:
          '{"editor":{"formatVersion":1,"document":{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"First line"}]}]}}}',
      },
      {
        id: 'a91fc68e-bd27-4f55-915b-598f4f92aa17',
        title: 'Future note',
        payload_version: 9,
        payload_json: '{ "future": [1,2] }',
      },
    ]);
    snapshot.close();
    store = new SqliteStore(sqlite.databasePath);
    expect(
      operations(store).read('87ef915e-06fc-4d13-8f50-4c66b724ce74'),
    ).toMatchObject({ status: 'ready', note: { revision: 1 } });
    store.close();
  },
);

sqliteTest(
  'a failed v4 upgrade leaves its source intact and a same-file repair succeeds',
  ({ sqlite }) => {
    const raw = sqlite.open();
    raw.exec(prior);
    raw.exec('CREATE TABLE note_heads (collision TEXT)');
    raw.close();
    const before = readFileSync(sqlite.databasePath);
    expect(() => new SqliteStore(sqlite.databasePath)).toThrow();
    expect(readFileSync(sqlite.databasePath)).toEqual(before);
    const folder = readdirSync(sqlite.root).find((name) =>
      name.startsWith('pre-upgrade-v4-'),
    );
    if (!folder) throw new Error('Missing retained v4 backup');
    const failedBackup = join(sqlite.root, folder, 'ariadne.sqlite');
    const repair = sqlite.open();
    repair.exec('DROP TABLE note_heads');
    repair.close();
    const store = new SqliteStore(sqlite.databasePath);
    expect(store.status().schemaVersion).toBe(11);
    store.close();
    const destination = join(sqlite.root, 'recovered');
    mkdirSync(destination);
    const restoredPath = join(destination, 'ariadne.sqlite');
    copyFileSync(failedBackup, restoredPath);
    const restored = new Database(restoredPath);
    restored.exec('DROP TABLE note_heads');
    restored.close();
    const recovered = new SqliteStore(restoredPath);
    expect(recovered.status().schemaVersion).toBe(11);
    recovered.close();
  },
);
