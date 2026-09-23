import { createHash, randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { expect } from 'vitest';
import { sqliteTest } from './fixtures/sqlite.ts';
import { SqliteStore } from '../src/service/infrastructure/sqlite-store.ts';
import {
  createNoteOperations,
  createContainerOperations,
  documentFromPlainText,
} from '../src/service/modules/content/index.ts';
import {
  SqliteNoteRepository,
  SqliteContainerRepository,
} from '../src/service/modules/content/infrastructure/index.ts';
import { createMembershipOperations } from '../src/service/modules/relationships/index.ts';
import { SqliteMembershipRepository } from '../src/service/modules/relationships/infrastructure/index.ts';
import {
  createApplicationService,
  localOwner,
  localOwnerAuthorization,
} from '../src/service/application.ts';
import type { Authorization } from '../src/service/application.ts';

const now = () => '2026-09-23T12:00:00.000Z';
const fingerprint = (value: string) =>
  createHash('sha256').update(value).digest('hex');
function operations(
  store: SqliteStore,
  authorization: Authorization = localOwnerAuthorization,
) {
  const notes = createNoteOperations(new SqliteNoteRepository(store), {
    actor: localOwner.id,
    now,
    uuid: randomUUID,
    fingerprint,
    authorizeWrite: (command) => {
      if (
        !authorization.allows(
          localOwner,
          command.kind === 'create'
            ? { operation: 'note:create' }
            : { operation: 'note:write', itemId: command.itemId },
        )
      )
        throw new Error('denied');
    },
  });
  const containers = createContainerOperations(
    new SqliteContainerRepository(store),
    {
      actor: localOwner.id,
      now,
      uuid: randomUUID,
      fingerprint,
      authorizeCreate: () => {
        if (
          !authorization.allows(localOwner, { operation: 'container:create' })
        )
          throw new Error('denied');
      },
    },
  );
  const memberships = createMembershipOperations(
    new SqliteMembershipRepository(store),
    {
      actor: localOwner.id,
      now,
      uuid: randomUUID,
      fingerprint,
      authorize: (command) => {
        if (
          !authorization.allows(localOwner, {
            operation: 'membership:read',
            containerId: command.containerId,
            memberId: command.memberId,
          }) ||
          !authorization.allows(localOwner, {
            operation: 'membership:write',
            containerId: command.containerId,
            memberId: command.memberId,
          })
        )
          throw new Error('denied');
      },
    },
  );
  const application = createApplicationService(localOwner, authorization, {
    notes,
    containers,
    memberships,
  });
  if (!application.notes || !application.containers || !application.memberships)
    throw new Error('Workspace operations unavailable');
  return {
    notes: application.notes,
    containers: application.containers,
    memberships: application.memberships,
  };
}
function saved<T extends { status: string }>(
  result: T,
): Extract<T, { status: 'saved' }> {
  if (result.status !== 'saved')
    throw new Error(`Expected saved, got ${result.status}`);
  return result as Extract<T, { status: 'saved' }>;
}
function createContainer(
  app: ReturnType<typeof operations>,
  title: string,
  type: 'project' | 'collection',
) {
  return saved(
    app.containers.execute({
      kind: 'create',
      containerType: type,
      title,
      description: '',
      expectedRevision: 0,
      idempotencyKey: randomUUID(),
    }),
  ).container;
}
function createNote(app: ReturnType<typeof operations>) {
  return saved(
    app.notes.execute({
      kind: 'create',
      expectedRevision: 0,
      idempotencyKey: randomUUID(),
      title: 'Shared note',
      editor: documentFromPlainText('before'),
    }),
  ).note;
}
sqliteTest(
  'one canonical note is edited in two contexts and survives detaching from one after restart',
  ({ sqlite }) => {
    let store = new SqliteStore(sqlite.databasePath);
    let app = operations(store);
    const createProject = {
      kind: 'create',
      containerType: 'project',
      title: 'Work',
      description: '',
      expectedRevision: 0,
      idempotencyKey: 'create-project',
    };
    const projectSaved = saved(app.containers.execute(createProject));
    const project = projectSaved.container;
    expect(app.containers.execute(createProject)).toEqual({
      ...projectSaved,
      status: 'replayed',
    });
    expect(
      app.containers.execute({ ...createProject, title: 'Different' }),
    ).toMatchObject({ status: 'invalid' });
    const collection = createContainer(app, 'Reading', 'collection');
    const note = createNote(app);
    const projectCommand = {
      kind: 'add',
      containerId: project.itemId,
      memberId: note.itemId,
      expectedRevision: 0,
      idempotencyKey: 'project-add',
    };
    const collectionCommand = {
      kind: 'add',
      containerId: collection.itemId,
      memberId: note.itemId,
      expectedRevision: 0,
      idempotencyKey: 'collection-add',
    };
    const attached = saved(app.memberships.execute(projectCommand));
    saved(app.memberships.execute(collectionCommand));
    expect(app.memberships.execute(projectCommand)).toEqual({
      ...attached,
      status: 'replayed',
    });
    expect(
      app.memberships.execute({ ...projectCommand, kind: 'remove' }),
    ).toMatchObject({ status: 'invalid' });
    expect(
      app.memberships.execute({ ...projectCommand, idempotencyKey: 'stale' }),
    ).toMatchObject({ status: 'conflict' });
    expect(
      app.memberships.execute({
        ...projectCommand,
        expectedRevision: 1,
        idempotencyKey: 'duplicate-add',
      }),
    ).toMatchObject({ status: 'invalid' });
    saved(
      app.notes.execute({
        kind: 'save',
        itemId: note.itemId,
        expectedRevision: 1,
        idempotencyKey: 'edit',
        title: 'Updated in both',
        editor: documentFromPlainText('after'),
      }),
    );
    expect(app.memberships.list(project.itemId)[0]?.membership.memberId).toBe(
      note.itemId,
    );
    expect(app.memberships.list(collection.itemId)[0]?.title).toBe(
      'Updated in both',
    );
    const detach = {
      kind: 'remove',
      containerId: project.itemId,
      memberId: note.itemId,
      expectedRevision: 1,
      idempotencyKey: 'detach',
    };
    const detached = saved(app.memberships.execute(detach));
    store.close();
    store = new SqliteStore(sqlite.databasePath);
    app = operations(store);
    expect(app.memberships.list(project.itemId)).toEqual([]);
    expect(
      app.memberships.list(collection.itemId)[0]?.membership.memberId,
    ).toBe(note.itemId);
    expect(app.notes.read(note.itemId)).toMatchObject({
      status: 'ready',
      note: { title: 'Updated in both', revision: 2 },
    });
    expect(app.memberships.read(project.itemId, note.itemId)).toMatchObject({
      revision: 2,
      attached: false,
    });
    const denyReplay: Authorization = {
      allows: (_actor, access) => access.operation !== 'membership:write',
    };
    expect(() =>
      operations(store, denyReplay).memberships.execute(detach),
    ).toThrow();
    expect(app.memberships.execute(detach)).toEqual({
      ...detached,
      status: 'replayed',
    });
    expect(
      app.memberships.execute({
        ...detach,
        expectedRevision: 2,
        idempotencyKey: 'duplicate-remove',
      }),
    ).toMatchObject({ status: 'invalid' });
    expect(
      store.read((session) =>
        session.get(
          'SELECT count(*) AS total FROM item_memberships WHERE container_id = ?',
          [collection.itemId],
        ),
      ),
    ).toEqual({ total: 1 });
    store.close();
  },
);
sqliteTest(
  'denied reads reveal neither container nor member title and denied writes do not change state',
  ({ sqlite }) => {
    const store = new SqliteStore(sqlite.databasePath);
    const open = operations(store);
    const container = createContainer(open, 'Private', 'project');
    const note = createNote(open);
    saved(
      open.memberships.execute({
        kind: 'add',
        containerId: container.itemId,
        memberId: note.itemId,
        expectedRevision: 0,
        idempotencyKey: 'add',
      }),
    );
    const denied: Authorization = {
      allows: (_actor, access) =>
        access.operation !== 'container:read' &&
        access.operation !== 'membership:write',
    };
    const app = operations(store, denied);
    expect(app.containers.read(container.itemId)).toEqual({
      status: 'missing',
    });
    expect(app.containers.read(randomUUID())).toEqual({ status: 'missing' });
    expect(app.containers.list()).toEqual([]);
    expect(() => app.memberships.list(container.itemId)).toThrow();
    expect(() => app.memberships.list(randomUUID())).toThrow();
    expect(() => app.memberships.read(container.itemId, note.itemId)).toThrow();
    expect(() =>
      app.memberships.execute({
        kind: 'remove',
        containerId: container.itemId,
        memberId: note.itemId,
        expectedRevision: 1,
        idempotencyKey: 'denied',
      }),
    ).toThrow();
    expect(open.memberships.read(container.itemId, note.itemId).attached).toBe(
      true,
    );
    let writeChecks = 0;
    const revoked: Authorization = {
      allows: (_actor, access) =>
        access.operation !== 'membership:write' || ++writeChecks === 1,
    };
    const revokedApp = operations(store, revoked);
    expect(() =>
      revokedApp.memberships.execute({
        kind: 'remove',
        containerId: container.itemId,
        memberId: note.itemId,
        expectedRevision: 1,
        idempotencyKey: 'revoked',
      }),
    ).toThrow();
    expect(writeChecks).toBe(2);
    expect(open.memberships.read(container.itemId, note.itemId).attached).toBe(
      true,
    );
    store.close();
  },
);
sqliteTest(
  'membership writes cannot disclose stale revisions or retry receipts without read access',
  ({ sqlite }) => {
    const store = new SqliteStore(sqlite.databasePath);
    const open = operations(store);
    const container = createContainer(open, 'Private', 'project');
    const note = createNote(open);
    const add = {
      kind: 'add',
      containerId: container.itemId,
      memberId: note.itemId,
      expectedRevision: 0,
      idempotencyKey: 'private-add',
    };
    saved(open.memberships.execute(add));
    const noRead: Authorization = {
      allows: (_actor, access) => access.operation !== 'membership:read',
    };
    const app = operations(store, noRead);
    expect(() => app.memberships.execute(add)).toThrow();
    expect(() =>
      app.memberships.execute({ ...add, idempotencyKey: 'stale' }),
    ).toThrow();
    expect(() =>
      app.memberships.execute({ ...add, memberId: randomUUID() }),
    ).toThrow();
    expect(open.memberships.read(container.itemId, note.itemId)).toMatchObject({
      attached: true,
      revision: 1,
    });
    let readChecks = 0;
    const revoked: Authorization = {
      allows: (_actor, access) =>
        access.operation !== 'membership:read' || ++readChecks === 1,
    };
    expect(() => operations(store, revoked).memberships.execute(add)).toThrow();
    expect(readChecks).toBe(2);
    store.close();
  },
);
sqliteTest(
  'injected outbox failure rolls back membership current, history and receipt',
  ({ sqlite }) => {
    const store = new SqliteStore(sqlite.databasePath);
    const app = operations(store);
    const container = createContainer(app, 'A', 'project');
    const note = createNote(app);
    const fault = new Database(sqlite.databasePath);
    fault.exec(
      "CREATE TRIGGER reject_membership_outbox BEFORE INSERT ON membership_outbox BEGIN SELECT RAISE(ABORT, 'injected failure'); END",
    );
    const command = {
      kind: 'add',
      containerId: container.itemId,
      memberId: note.itemId,
      expectedRevision: 0,
      idempotencyKey: 'rollback',
    };
    expect(() => app.memberships.execute(command)).toThrow(/injected failure/);
    expect(app.memberships.read(container.itemId, note.itemId).revision).toBe(
      0,
    );
    expect(
      store.read((session) =>
        session.get('SELECT count(*) AS total FROM item_memberships'),
      ),
    ).toEqual({ total: 0 });
    expect(
      store.read((session) =>
        session.get('SELECT count(*) AS total FROM membership_change_sets'),
      ),
    ).toEqual({ total: 0 });
    expect(
      store.read((session) =>
        session.get('SELECT count(*) AS total FROM membership_receipts'),
      ),
    ).toEqual({ total: 0 });
    fault.exec('DROP TRIGGER reject_membership_outbox');
    fault.close();
    expect(app.memberships.execute(command).status).toBe('saved');
    store.close();
  },
);
