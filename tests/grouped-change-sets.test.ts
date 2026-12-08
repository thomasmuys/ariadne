import { randomUUID } from 'node:crypto';
import { expect } from 'vitest';
import { sqliteTest as test } from './fixtures/sqlite.ts';
import { SqliteStore } from '../src/service/infrastructure/sqlite-store.ts';
import { createLocalGroupedOperations } from '../src/service/infrastructure/grouped-composition.ts';
import { createLocalNoteOperations } from '../src/service/infrastructure/note-composition.ts';
import { documentFromPlainText } from '../src/service/modules/content/index.ts';
import { localOwner, localOwnerAuthorization } from '../src/service/application.ts';
import type { Authorization } from '../src/service/application.ts';

const note = (key: string, title = 'Shared note') => ({
  kind: 'create', expectedRevision: 0, idempotencyKey: key,
  title, editor: documentFromPlainText(title),
});
const container = (key: string) => ({
  kind: 'create', containerType: 'project', expectedRevision: 0,
  idempotencyKey: key, title: 'Shared project', description: '',
});
const attach = (key: string) => ({
  kind: 'add', containerId: { step: 'project' },
  memberId: { step: 'note' }, expectedRevision: 0, idempotencyKey: key,
});
const steps = () => [
  { stepId: 'project', kind: 'container', command: container(randomUUID()) },
  { stepId: 'note', kind: 'note', command: note(randomUUID()) },
  { stepId: 'attach', kind: 'membership', command: attach(randomUUID()) },
];
const trackedTables = [
  'content_items', 'note_heads', 'note_revisions', 'note_change_sets',
  'note_receipts', 'note_outbox', 'container_lifecycle_heads',
  'container_change_sets', 'container_revisions', 'container_lifecycle_change_sets',
  'container_lifecycle_revisions', 'container_receipts', 'container_outbox',
  'item_memberships', 'membership_heads', 'membership_change_sets',
  'membership_receipts', 'membership_outbox', 'grouped_change_sets',
] as const;
function counts(store: SqliteStore) {
  return store.read((session) => Object.fromEntries(trackedTables.map((table) => {
    const row = session.get(`SELECT count(*) AS count FROM ${table}`);
    if (typeof row !== 'object' || row === null || !('count' in row))
      throw new Error('Invalid count');
    return [table, row.count];
  })));
}

test('commits container, note and shared membership with stable results and one group header', ({ sqlite }) => {
  let store = new SqliteStore(sqlite.databasePath);
  const groups = createLocalGroupedOperations(store, localOwner, localOwnerAuthorization);
  const result = groups.execute({ steps: steps() });
  if (result.status !== 'saved') throw new Error(JSON.stringify(result));
  expect(result.steps.map((step) => step.stepId)).toEqual(['project', 'note', 'attach']);
  const project = result.steps[0];
  const noteStep = result.steps[1];
  const attached = result.steps[2];
  if (project?.kind !== 'container' || noteStep?.kind !== 'note' || attached?.kind !== 'membership')
    throw new Error('Unexpected grouped results');
  expect(attached.result.membership).toMatchObject({
    containerId: project.result.container.itemId,
    memberId: noteStep.result.note.itemId,
    revision: 1, attached: true,
  });
  const header = store.read((session) => session.get('SELECT * FROM grouped_change_sets WHERE id=?', [result.groupId]));
  expect(header).toMatchObject({
    id: result.groupId, actor: localOwner.id, step_count: 3,
    authorship_kind: 'human', external_session_id: null,
  });
  for (const [table, step] of [
    ['container_change_sets', 1], ['container_lifecycle_change_sets', 1],
    ['note_change_sets', 2], ['membership_change_sets', 3],
  ] as const) {
    expect(store.read((session) => session.get(
      `SELECT group_id,group_step,actor,authorship_kind,external_session_id FROM ${table}`,
    ))).toMatchObject({
      group_id: result.groupId, group_step: step,
      actor: localOwner.id, authorship_kind: 'human', external_session_id: null,
    });
  }
  store.close();
  store = new SqliteStore(sqlite.databasePath);
  expect(counts(store)).toMatchObject({
    content_items: 2, note_revisions: 1, membership_heads: 1,
    grouped_change_sets: 1, note_receipts: 1, container_receipts: 1,
    membership_receipts: 1, note_outbox: 1, container_outbox: 1,
    membership_outbox: 1,
  });
  store.close();
});

test('a later note save can reference an earlier create and preserves both revisions', ({ sqlite }) => {
  const store = new SqliteStore(sqlite.databasePath);
  const groups = createLocalGroupedOperations(store, localOwner, localOwnerAuthorization);
  const result = groups.execute({ steps: [
    { stepId: 'note', kind: 'note', command: note(randomUUID(), 'First') },
    { stepId: 'save', kind: 'note', command: {
      kind: 'save', itemId: { step: 'note' }, expectedRevision: 1,
      idempotencyKey: randomUUID(), title: 'Second', editor: documentFromPlainText('Second'),
    } },
  ] });
  if (result.status !== 'saved') throw new Error(JSON.stringify(result));
  expect(result.steps[0]?.kind).toBe('note');
  expect(result.steps[1]?.kind).toBe('note');
  expect(store.read((session) => session.all(
    'SELECT revision,group_step FROM note_revisions r JOIN note_change_sets c ON c.id=r.change_set_id ORDER BY revision',
  ))).toEqual([{ revision: 1, group_step: 1 }, { revision: 2, group_step: 2 }]);
  store.close();
});

for (const failure of ['invalid', 'stale', 'denied', 'outbox'] as const) {
test(`a ${failure} late step rolls back all state, history, receipts and events after reopen`,
  ({ sqlite }) => {
    let store = new SqliteStore(sqlite.databasePath);
    const before = counts(store);
    let authorization: Authorization = localOwnerAuthorization;
    if (failure === 'denied') authorization = {
      allows: (actor, access) => access.operation !== 'membership:write'
        && localOwnerAuthorization.allows(actor, access),
    };
    if (failure === 'outbox') sqlite.open().exec(
      "CREATE TRIGGER reject_group_outbox BEFORE INSERT ON membership_outbox BEGIN SELECT RAISE(ABORT, 'injected outbox failure'); END",
    );
    const groups = createLocalGroupedOperations(store, localOwner, authorization);
    const input = steps();
    if (failure === 'invalid' && input[2]) input[2].command = { ...attach(randomUUID()), kind: 'remove' };
    if (failure === 'stale' && input[2]) input[2].command = { ...attach(randomUUID()), expectedRevision: 7 };
    if (failure === 'denied' || failure === 'outbox')
      expect(() => groups.execute({ steps: input })).toThrow();
    else expect(groups.execute({ steps: input })).toMatchObject({
      status: 'rejected', stepId: 'attach',
    });
    expect(counts(store)).toEqual(before);
    store.close();
    store = new SqliteStore(sqlite.databasePath);
    expect(counts(store)).toEqual(before);
    store.close();
  },
);
}

test('rejects forward, duplicate, wrong-kind and mixed replay references without partial writes', ({ sqlite }) => {
  const store = new SqliteStore(sqlite.databasePath);
  const groups = createLocalGroupedOperations(store, localOwner, localOwnerAuthorization);
  const before = counts(store);
  expect(groups.execute({ steps: [
    { stepId: 'attach', kind: 'membership', command: attach(randomUUID()) },
    ...steps().slice(0, 2),
  ] })).toMatchObject({ status: 'rejected', stepId: 'attach' });
  expect(groups.execute({ steps: [
    { stepId: 'same', kind: 'note', command: note(randomUUID()) },
    { stepId: 'same', kind: 'note', command: note(randomUUID()) },
  ] })).toMatchObject({ status: 'rejected', stepId: null });
  expect(groups.execute({ steps: [
    { stepId: 'project', kind: 'note', command: note(randomUUID()) },
    { stepId: 'note', kind: 'note', command: note(randomUUID()) },
    { stepId: 'attach', kind: 'membership', command: attach(randomUUID()) },
  ] })).toMatchObject({ status: 'rejected', stepId: 'attach' });
  expect(counts(store)).toEqual(before);
  const existing = createLocalNoteOperations(store, localOwner, localOwnerAuthorization)
    .execute(note('already-committed'));
  if (existing.status !== 'saved') throw new Error('Could not create initial receipt');
  const after = counts(store);
  expect(groups.execute({ steps: [
    { stepId: 'project', kind: 'container', command: container(randomUUID()) },
    { stepId: 'note', kind: 'note', command: note('already-committed') },
  ] })).toMatchObject({ status: 'rejected', stepId: 'note' });
  expect(counts(store)).toEqual(after);
  store.close();
});
