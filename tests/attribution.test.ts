import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import { sqliteTest as test } from './fixtures/sqlite.ts';
import { SqliteStore } from '../src/service/infrastructure/sqlite-store.ts';
import { createLocalNoteOperations } from '../src/service/infrastructure/note-composition.ts';
import { createLocalResourceOperations } from '../src/service/infrastructure/resource-composition.ts';
import { createLocalWorkspaceOperations } from '../src/service/infrastructure/workspace-composition.ts';
import {
  createApplicationService,
  localOwner,
  localOwnerAuthorization,
  type Actor,
  type Authorization,
} from '../src/service/application.ts';
import { documentFromPlainText } from '../src/service/modules/content/index.ts';

const allow: Authorization = { allows: () => true };
const agent = (session: string): Actor => ({
  id: localOwner.id, // Deliberate overlap with the local principal ID.
  kind: 'external',
  authorship: 'agent',
  externalSessionId: session,
});

function row(store: SqliteStore, table: string, id: string) {
  const value = store.read((session) =>
    session.get(
      `SELECT actor,authorship_kind,external_session_id,${table === 'resource_change_sets' ? 'created_at' : 'occurred_at'} AS occurred_at FROM ${table} WHERE id=?`,
      [id],
    ),
  );
  if (!value) throw new Error(`Missing ${table} attribution`);
  return value;
}

function soleId(store: SqliteStore, table: string, predicate: string) {
  const result = store.read((session) =>
    session.get(`SELECT id FROM ${table} WHERE ${predicate}`),
  );
  if (
    typeof result !== 'object' ||
    result === null ||
    !('id' in result) ||
    typeof result.id !== 'string'
  )
    throw new Error(`Missing ${table} change`);
  return result.id;
}

test('local accepted note, container lifecycle and membership changes carry human attribution', ({
  sqlite,
}) => {
  const store = new SqliteStore(sqlite.databasePath);
  const notes = createLocalNoteOperations(
    store,
    localOwner,
    localOwnerAuthorization,
  );
  const { containers, memberships } = createLocalWorkspaceOperations(
    store,
    localOwner,
    localOwnerAuthorization,
  );
  const noteCommand = {
    kind: 'create',
    expectedRevision: 0,
    idempotencyKey: 'note-one',
    title: 'Note',
    editor: documentFromPlainText('one'),
  } as const;
  expect(
    notes.execute({ ...noteCommand, actor: 'spoof', authorship: 'agent' }),
  ).toMatchObject({ status: 'invalid' });
  const createdNote = notes.execute(noteCommand);
  if (createdNote.status !== 'saved') throw new Error('Note not saved');
  const savedNote = notes.execute({
    kind: 'save',
    itemId: createdNote.note.itemId,
    expectedRevision: 1,
    idempotencyKey: 'note-two',
    title: 'Edited',
    editor: documentFromPlainText('two'),
  });
  expect(savedNote.status).toBe('saved');
  const containerCommand = {
    kind: 'create',
    containerType: 'project',
    title: 'Project',
    description: '',
    expectedRevision: 0,
    idempotencyKey: 'project-one',
  } as const;
  expect(
    containers.execute({ ...containerCommand, externalSessionId: 'fake' }),
  ).toMatchObject({ status: 'invalid' });
  const created = containers.execute(containerCommand);
  if (created.status !== 'saved') throw new Error('Container not saved');
  const link = {
    kind: 'add',
    containerId: created.container.itemId,
    memberId: createdNote.note.itemId,
    expectedRevision: 0,
    idempotencyKey: 'member-one',
  } as const;
  expect(memberships.execute({ ...link, actor: 'spoof' })).toMatchObject({
    status: 'invalid',
  });
  expect(memberships.execute(link).status).toBe('saved');
  expect(
    memberships.execute({
      ...link,
      kind: 'remove',
      expectedRevision: 1,
      idempotencyKey: 'member-two',
    }).status,
  ).toBe('saved');
  const deletion = {
    kind: 'delete',
    itemId: created.container.itemId,
    expectedRevision: 1,
    idempotencyKey: 'project-delete',
  } as const;
  expect(containers.execute(deletion).status).toBe('saved');
  expect(
    containers.execute({
      ...deletion,
      kind: 'restore',
      expectedRevision: 2,
      idempotencyKey: 'project-restore',
    }).status,
  ).toBe('saved');
  for (const table of [
    'note_change_sets',
    'container_change_sets',
    'container_lifecycle_change_sets',
    'membership_change_sets',
  ]) {
    const changes = store.read((session) =>
      session.all(
        `SELECT actor,authorship_kind,external_session_id,occurred_at FROM ${table}`,
      ),
    );
    expect(changes.length).toBeGreaterThan(0);
    for (const change of changes)
      expect(change).toMatchObject({
        actor: localOwner.id,
        authorship_kind: 'human',
        external_session_id: null,
      });
    expect(
      changes.every(
        (change) =>
          typeof change === 'object' &&
          change !== null &&
          'occurred_at' in change &&
          typeof change.occurred_at === 'string',
      ),
    ).toBe(true);
  }
  expect(
    store.read((s) => s.get('SELECT count(*) AS count FROM note_change_sets')),
  ).toEqual({ count: 2 });
  expect(
    store.read((s) =>
      s.get('SELECT count(*) AS count FROM container_lifecycle_change_sets'),
    ),
  ).toEqual({ count: 3 });
  expect(
    store.read((s) =>
      s.get('SELECT count(*) AS count FROM membership_change_sets'),
    ),
  ).toEqual({ count: 2 });
  store.close();
});

test('trusted agent session is frozen at acceptance and receipt keys cannot collide with the local owner', ({
  sqlite,
}) => {
  let store = new SqliteStore(sqlite.databasePath);
  const command = {
    kind: 'create',
    expectedRevision: 0,
    idempotencyKey: 'same-key',
    title: 'Agent note',
    editor: documentFromPlainText('agent'),
  } as const;
  const owner = createLocalNoteOperations(store, localOwner, allow);
  const external = createLocalNoteOperations(store, agent('session-a'), allow);
  expect(() =>
    createApplicationService(agent('session-a'), allow, {}),
  ).toThrow();
  expect(owner.execute(command).status).toBe('saved');
  const accepted = external.execute(command);
  if (accepted.status !== 'saved') throw new Error('Agent note not saved');
  const id = soleId(
    store,
    'note_change_sets',
    `item_id='${accepted.note.itemId}'`,
  );
  const original = row(store, 'note_change_sets', id);
  expect(original).toMatchObject({
    actor: localOwner.id,
    authorship_kind: 'agent',
    external_session_id: 'session-a',
  });
  expect(() =>
    store.transaction((session) =>
      session.run(
        'UPDATE note_change_sets SET authorship_kind = ? WHERE id = ?',
        ['human', id],
      ),
    ),
  ).toThrow('Note change set is immutable');
  store.close();
  store = new SqliteStore(sqlite.databasePath);
  const retried = createLocalNoteOperations(
    store,
    agent('session-b'),
    allow,
  ).execute(command);
  expect(retried.status).toBe('replayed');
  expect(row(store, 'note_change_sets', id)).toEqual(original);
  expect(
    store.read((s) => s.get('SELECT count(*) AS count FROM note_change_sets')),
  ).toEqual({ count: 2 });
  store.close();
});

test('resource import retains the initiating trusted session through a restart and replay', ({
  sqlite,
}) => {
  const root = join(sqlite.root, 'managed');
  mkdirSync(root);
  const source = join(sqlite.root, 'later.txt');
  const command = {
    kind: 'import-managed',
    expectedRevision: 0,
    sourcePath: source,
    originalName: 'later.txt',
    mediaType: 'text/plain',
    idempotencyKey: 'resource-one',
  } as const;
  let store = new SqliteStore(sqlite.databasePath);
  const initial = createLocalResourceOperations(
    store,
    root,
    agent('session-a'),
    allow,
  );
  expect(initial.importManaged({ ...command, actor: 'spoof' })).toMatchObject({
    status: 'invalid',
  });
  expect(initial.importManaged(command).status).toBe('retryable');
  expect(
    store.read((s) =>
      s.get(
        'SELECT actor_identity,authorship_kind,external_session_id FROM resource_import_intents',
      ),
    ),
  ).toEqual({
    actor_identity: localOwner.id,
    authorship_kind: 'agent',
    external_session_id: 'session-a',
  });
  store.close();
  writeFileSync(source, 'durable bytes');
  store = new SqliteStore(sqlite.databasePath);
  const resumed = createLocalResourceOperations(
    store,
    root,
    agent('session-b'),
    allow,
  );
  const imported = resumed.importManaged(command);
  expect(imported.status).toBe('imported');
  const id = soleId(store, 'resource_change_sets', 'new_revision=1');
  const original = row(store, 'resource_change_sets', id);
  expect(original).toMatchObject({
    actor: localOwner.id,
    authorship_kind: 'agent',
    external_session_id: 'session-a',
  });
  expect(resumed.importManaged(command).status).toBe('replayed');
  expect(row(store, 'resource_change_sets', id)).toEqual(original);
  store.close();
});

test('failed acceptance rolls back attribution with current state, history and receipt', ({
  sqlite,
}) => {
  const store = new SqliteStore(sqlite.databasePath);
  const raw = sqlite.open();
  raw.exec(`CREATE TRIGGER reject_note_receipt
    BEFORE INSERT ON note_receipts
    BEGIN SELECT RAISE(ABORT, 'injected receipt failure'); END`);
  raw.close();
  const notes = createLocalNoteOperations(
    store,
    localOwner,
    localOwnerAuthorization,
  );
  expect(() =>
    notes.execute({
      kind: 'create',
      expectedRevision: 0,
      idempotencyKey: 'failure',
      title: 'Would fail',
      editor: documentFromPlainText('not accepted'),
    }),
  ).toThrow('injected receipt failure');
  for (const table of [
    'content_items',
    'note_heads',
    'note_revisions',
    'note_change_sets',
    'note_receipts',
    'note_outbox',
  ])
    expect(
      store.read((session) =>
        session.get(`SELECT count(*) AS count FROM ${table}`),
      ),
    ).toEqual({ count: 0 });
  store.close();
});
