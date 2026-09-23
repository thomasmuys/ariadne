import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import { sqliteTest as test } from './fixtures/sqlite.ts';
import { SqliteStore } from '../src/service/infrastructure/sqlite-store.ts';
import { createLocalNoteOperations } from '../src/service/infrastructure/note-composition.ts';
import { createLocalResourceOperations } from '../src/service/infrastructure/resource-composition.ts';
import { ApplicationAuthorizationError } from '../src/service/index.ts';
import {
  createApplicationService,
  localOwner,
  localOwnerAuthorization,
  type Access,
  type Authorization,
} from '../src/service/application.ts';
import { documentFromPlainText } from '../src/service/modules/content/index.ts';

function service(
  store: SqliteStore,
  authorization: Authorization,
  resourcesRoot?: string,
) {
  return createApplicationService(localOwner, authorization, {
    notes: createLocalNoteOperations(store, localOwner, authorization),
    ...(resourcesRoot
      ? {
          resources: createLocalResourceOperations(
            store,
            resourcesRoot,
            localOwner,
            authorization,
          ),
        }
      : {}),
  });
}

function create(key: string, title: string) {
  return {
    kind: 'create',
    expectedRevision: 0,
    idempotencyKey: key,
    title,
    editor: documentFromPlainText(title),
  } as const;
}

function count(store: SqliteStore, table: string): number {
  const row = store.read((session) =>
    session.get(`SELECT count(*) AS total FROM ${table}`),
  );
  if (
    typeof row !== 'object' ||
    row === null ||
    !('total' in row) ||
    typeof row.total !== 'number'
  )
    throw new Error('Invalid count');
  return row.total;
}

test('denied and changed write decisions leave no note current, history, receipt or outbox rows', ({
  sqlite,
}) => {
  const store = new SqliteStore(sqlite.databasePath);
  let decisions = 0;
  const authorization: Authorization = {
    allows: (_actor, access) =>
      access.operation !== 'note:create' || ++decisions === 1,
  };
  const app = service(store, authorization);
  expect(() => app.notes?.execute(create('denied', 'Hidden'))).toThrow(
    'Operation is not authorized',
  );
  for (const table of [
    'content_items',
    'note_heads',
    'note_revisions',
    'note_change_sets',
    'note_receipts',
    'note_outbox',
  ])
    expect(count(store, table)).toBe(0);
  expect(() =>
    createApplicationService(
      {
        id: 'external',
        kind: 'local-owner',
        authorship: 'human',
        externalSessionId: null,
      },
      localOwnerAuthorization,
      {},
    ),
  ).toThrow(ApplicationAuthorizationError);
  store.close();
});

test('authorized service keeps stale revision and same-key replay semantics while hiding denied reads and lists', ({
  sqlite,
}) => {
  const store = new SqliteStore(sqlite.databasePath);
  const owner = service(store, localOwnerAuthorization);
  const first = owner.notes?.execute(create('one', 'Visible'));
  const second = owner.notes?.execute(create('two', 'Hidden'));
  if (first?.status !== 'saved' || second?.status !== 'saved')
    throw new Error('Expected saves');
  const hiddenId = second.note.itemId;
  const limited: Authorization = {
    allows: (_actor, access: Access) =>
      access.operation !== 'note:notifications' &&
      !(
        (access.operation === 'note:read' ||
          access.operation === 'note:write') &&
        access.itemId === hiddenId
      ),
  };
  const app = service(store, limited);
  expect(app.notes?.read(hiddenId)).toEqual({ status: 'missing' });
  expect(
    app.notes
      ?.list()
      .map((entry) =>
        entry.status === 'ready' ? entry.note.itemId : entry.itemId,
      ),
  ).toEqual([first.note.itemId]);
  expect(() => app.notes?.notifications(0)).toThrow(
    ApplicationAuthorizationError,
  );
  expect(() => app.notes?.notifications(second.sequence)).toThrow(
    ApplicationAuthorizationError,
  );
  expect(() =>
    app.notes?.execute({
      ...create('hidden-save', 'Changed'),
      kind: 'save',
      itemId: hiddenId,
      expectedRevision: 1,
    }),
  ).toThrow(ApplicationAuthorizationError);
  const save = {
    kind: 'save',
    itemId: first.note.itemId,
    expectedRevision: 1,
    idempotencyKey: 'save-one',
    title: 'Changed',
    editor: documentFromPlainText('Changed'),
  };
  const accepted = app.notes?.execute(save);
  expect(accepted?.status).toBe('saved');
  expect(app.notes?.execute(save)).toEqual({ ...accepted, status: 'replayed' });
  expect(
    app.notes?.execute({ ...save, idempotencyKey: 'stale-one' }),
  ).toMatchObject({ status: 'conflict' });
  expect(count(store, 'note_revisions')).toBe(3);
  store.close();
});

test('write permission without read permission cannot disclose stale or replayed note snapshots', ({
  sqlite,
}) => {
  const store = new SqliteStore(sqlite.databasePath);
  const owner = service(store, localOwnerAuthorization);
  const first = owner.notes?.execute(create('protected', 'Private body'));
  if (first?.status !== 'saved') throw new Error('Expected save');
  const save = {
    kind: 'save',
    itemId: first.note.itemId,
    expectedRevision: 1,
    idempotencyKey: 'protected-save',
    title: 'New private body',
    editor: documentFromPlainText('New private body'),
  };
  expect(owner.notes?.execute(save).status).toBe('saved');
  const writeOnly = service(store, {
    allows: (_actor, access) => access.operation !== 'note:read',
  });
  expect(writeOnly.notes?.read(first.note.itemId)).toEqual({
    status: 'missing',
  });
  expect(() => writeOnly.notes?.execute(save)).toThrow(
    ApplicationAuthorizationError,
  );
  expect(() =>
    writeOnly.notes?.execute({ ...save, idempotencyKey: 'stale-probe' }),
  ).toThrow(ApplicationAuthorizationError);
  expect(count(store, 'note_revisions')).toBe(2);
  expect(count(store, 'note_receipts')).toBe(2);
  store.close();
});

test('resource authorization is checked before durable intent and original staging', ({
  sqlite,
}) => {
  const store = new SqliteStore(sqlite.databasePath);
  const root = join(sqlite.root, 'managed');
  mkdirSync(root);
  const sourcePath = join(sqlite.root, 'source.txt');
  writeFileSync(sourcePath, 'immutable source');
  let checks = 0;
  const authorization: Authorization = {
    allows: (_actor, access) =>
      access.operation !== 'resource:import' || ++checks === 1,
  };
  const app = service(store, authorization, root);
  expect(() =>
    app.resources?.importManaged({
      kind: 'import-managed',
      expectedRevision: 0,
      sourcePath,
      originalName: 'source.txt',
      mediaType: 'text/plain',
      idempotencyKey: 'denied-import',
    }),
  ).toThrow(ApplicationAuthorizationError);
  expect(count(store, 'resource_import_intents')).toBe(0);
  expect(count(store, 'resources')).toBe(0);
  expect(count(store, 'resource_outbox')).toBe(0);
  store.close();
});

test('revoked import cannot accept metadata and a same-key authorized retry finishes the intent', ({
  sqlite,
}) => {
  const store = new SqliteStore(sqlite.databasePath);
  const root = join(sqlite.root, 'managed');
  mkdirSync(root);
  const sourcePath = join(sqlite.root, 'source.txt');
  writeFileSync(sourcePath, 'immutable source');
  let checks = 0;
  let revoked = true;
  const authorization: Authorization = {
    allows: (_actor, access) =>
      access.operation !== 'resource:import' || !revoked || ++checks <= 3,
  };
  const app = service(store, authorization, root);
  const command = {
    kind: 'import-managed',
    expectedRevision: 0,
    sourcePath,
    originalName: 'source.txt',
    mediaType: 'text/plain',
    idempotencyKey: 'retry-import',
  };
  expect(() => app.resources?.importManaged(command)).toThrow(
    ApplicationAuthorizationError,
  );
  expect(count(store, 'resource_import_intents')).toBe(1);
  for (const table of [
    'resources',
    'resource_revisions',
    'resource_change_sets',
    'resource_receipts',
    'resource_outbox',
  ])
    expect(count(store, table)).toBe(0);
  revoked = false;
  const accepted = app.resources?.importManaged(command);
  expect(accepted?.status).toBe('imported');
  if (accepted?.status !== 'imported') throw new Error('Expected import');
  expect(count(store, 'resource_import_intents')).toBe(0);
  expect(app.resources?.importManaged(command)).toEqual({
    ...accepted,
    status: 'replayed',
  });
  const restricted = service(
    store,
    {
      allows: (_actor, access) =>
        access.operation !== 'resource:read' &&
        access.operation !== 'resource:notifications',
    },
    root,
  );
  expect(restricted.resources?.read(accepted.resource.id)).toEqual({
    status: 'missing',
  });
  expect(restricted.resources?.resolve(accepted.resource.id)).toEqual({
    status: 'missing-resource',
  });
  expect(() => restricted.resources?.notifications(0)).toThrow(
    ApplicationAuthorizationError,
  );
  expect(() => restricted.resources?.notifications(accepted.sequence)).toThrow(
    ApplicationAuthorizationError,
  );
  store.close();
});
