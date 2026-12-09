import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { MAX_LABELS, TaskError, TaskStore, type TaskChange } from './tasks.ts';

let database: OpenedDatabase;
let store: TaskStore;

beforeEach(() => {
  database = openDatabase(':memory:');
  store = new TaskStore(database.db);
});
afterEach(() => database.close());

/** Titles per status, in order. */
function board() {
  const out: Record<string, string[]> = { todo: [], doing: [], done: [] };
  for (const task of store.list()) out[task.status]!.push(task.title);
  return out;
}

describe('TaskStore', () => {
  it('adds tasks at the end of their status with keys that are never reused', () => {
    const a = store.create('A');
    store.create('B');
    store.create('C', 'doing');
    expect(a).toMatchObject({ key: 'T-1', status: 'todo', position: 0 });
    expect(board()).toEqual({ todo: ['A', 'B'], doing: ['C'], done: [] });

    store.delete(a.id);
    expect(store.create('D').key).toBe('T-4');
  });

  it('moves tasks within and between statuses', () => {
    const a = store.create('A');
    store.create('B');
    store.create('C');
    store.create('X', 'done');

    store.move(a.id, 'todo', 2);
    expect(board().todo).toEqual(['B', 'C', 'A']);

    const changed = store.move(a.id, 'done', 0);
    expect(board()).toEqual({ todo: ['B', 'C'], doing: [], done: ['A', 'X'] });
    expect(changed.map((task) => task.title).sort()).toEqual(['A', 'X']);
    expect(store.list().map((task) => task.position)).toEqual([0, 1, 0, 1]);

    // An index past the end means the end.
    store.move(a.id, 'doing', 99);
    expect(board().doing).toEqual(['A']);
  });

  it('closes the gap when a task is deleted', () => {
    store.create('A');
    const b = store.create('B');
    store.create('C');
    store.delete(b.id);
    expect(store.list().map((task) => [task.title, task.position])).toEqual([
      ['A', 0],
      ['C', 1],
    ]);
  });

  it('renames tasks and reports missing ones', () => {
    const a = store.create('A');
    expect(store.rename(a.id, 'Better').title).toBe('Better');
    const missing = '00000000-0000-4000-8000-000000000000';
    expect(() => store.rename(missing, 'x')).toThrow(TaskError);
    expect(() => store.move(missing, 'done', 0)).toThrow(TaskError);
    expect(() => store.delete(missing)).toThrow(TaskError);
    expect(() => store.load(missing)).toThrow(TaskError);
  });

  it('stores the description as Yjs and refuses broken updates', () => {
    const task = store.create('A');
    const doc = new Y.Doc();
    doc.getXmlFragment('content').insert(0, [new Y.XmlText('Notes')]);
    store.applyUpdate(task.id, Y.encodeStateAsUpdate(doc));

    const loaded = new Y.Doc();
    Y.applyUpdate(loaded, store.load(task.id));
    expect(loaded.getXmlFragment('content').toString()).toBe('Notes');
    expect(() => store.applyUpdate(task.id, new Uint8Array([1, 2, 3]))).toThrow(
      TaskError,
    );
  });

  it('tells listeners about every change with its origin', () => {
    const changes: TaskChange[] = [];
    store.onChange((change) => changes.push(change));
    const task = store.create('A', 'todo', 'me');
    store.rename(task.id, 'B', 'me');
    store.applyUpdate(task.id, Y.encodeStateAsUpdate(new Y.Doc()), 'agent');
    store.move(task.id, 'todo', 0, 'me');
    store.delete(task.id);
    expect(changes.map((change) => [change.kind, change.origin])).toEqual([
      ['list', 'me'],
      ['list', 'me'],
      ['description', 'agent'],
      ['list', undefined],
    ]);
  });

  it('sets priority, due date and labels, and keeps them through moves', () => {
    const a = store.create('A');
    expect(a).toMatchObject({ priority: 'none', dueDate: null, labels: [] });
    const zeta = store.createLabel('Zeta');
    const alpha = store.createLabel('alpha', 'red');
    const changes: TaskChange[] = [];
    store.onChange((change) => changes.push(change));

    const set = store.setFields(a.id, {
      priority: 'high',
      dueDate: '2026-12-11',
      labels: [zeta.id, alpha.id, zeta.id],
    });
    // Labels come back by name, without duplicates.
    expect(set).toMatchObject({
      priority: 'high',
      dueDate: '2026-12-11',
      labels: [alpha.id, zeta.id],
    });
    expect(changes).toHaveLength(1);

    // Left-out fields stay; null clears the date.
    expect(store.setFields(a.id, { dueDate: null })).toMatchObject({
      priority: 'high',
      dueDate: null,
      labels: [alpha.id, zeta.id],
    });
    // Nothing new: nothing to tell anyone.
    store.setFields(a.id, { priority: 'high', labels: [zeta.id, alpha.id] });
    expect(changes).toHaveLength(2);

    const [moved] = store.move(a.id, 'doing', 0);
    expect(moved).toMatchObject({
      priority: 'high',
      labels: [alpha.id, zeta.id],
    });
    expect(store.list()[0]).toMatchObject({ labels: [alpha.id, zeta.id] });
    expect(store.rename(a.id, 'A2').labels).toEqual([alpha.id, zeta.id]);
  });

  it('refuses labels that do not exist and changes nothing', () => {
    const a = store.create('A');
    const label = store.createLabel('Bug');
    expect(() =>
      store.setFields(a.id, {
        priority: 'low',
        labels: [label.id, '00000000-0000-4000-8000-000000000000'],
      }),
    ).toThrow(TaskError);
    expect(store.get(a.id)).toMatchObject({ priority: 'none', labels: [] });
  });

  it('keeps label names unique ignoring case and picks unused colours', () => {
    const bug = store.createLabel('Bug');
    expect(store.createLabel('  bug ')).toEqual(bug);
    const ui = store.createLabel('UI');
    expect(ui.color).not.toBe(bug.color);
    expect(() => store.updateLabel(ui.id, { name: 'BUG' })).toThrow(
      /already a label called Bug/,
    );
    expect(store.updateLabel(bug.id, { name: 'Bugs', color: 'gray' })).toEqual({
      id: bug.id,
      name: 'Bugs',
      color: 'gray',
    });
    // Renaming to another case of its own name is fine.
    expect(store.updateLabel(ui.id, { name: 'ui' }).name).toBe('ui');
    expect(store.labels().map((l) => l.name)).toEqual(['Bugs', 'ui']);
  });

  it('takes a deleted label off its tasks', () => {
    const a = store.create('A');
    const label = store.createLabel('Bug');
    store.setFields(a.id, { labels: [label.id] });
    store.deleteLabel(label.id);
    expect(store.get(a.id).labels).toEqual([]);
    expect(store.labels()).toEqual([]);
    expect(() => store.deleteLabel(label.id)).toThrow(TaskError);
  });

  it('matches label names ignoring case beyond ASCII, and caps their number', () => {
    const team = store.createLabel('Équipe');
    expect(store.createLabel('équipe')).toEqual(team);
    for (let i = store.labels().length; i < MAX_LABELS; i += 1) {
      store.createLabel(`L${i}`);
    }
    expect(() => store.createLabel('One more')).toThrow(/already 200 labels/);
    // An existing name still resolves at the cap.
    expect(store.createLabel('ÉQUIPE')).toEqual(team);
  });

  it('makes epics and subtasks, and keeps them when the parent is deleted', () => {
    const epic = store.create('Combat', 'todo', undefined, { kind: 'epic' });
    const task = store.create('Hit boxes', 'todo', undefined, {
      parentId: epic.id,
    });
    const sub = store.create('Draw them', 'doing', undefined, {
      parentId: task.id,
    });
    expect(epic).toMatchObject({ kind: 'epic', parentId: null });
    expect(store.get(sub.id)).toMatchObject({
      kind: 'task',
      parentId: task.id,
      status: 'doing',
    });

    store.delete(task.id);
    expect(store.get(sub.id).parentId).toBeNull();
    expect(store.get(epic.id).kind).toBe('epic');
  });

  it('refuses chains deeper than epic, task, subtask', () => {
    const epic = store.create('Epic', 'todo', undefined, { kind: 'epic' });
    const task = store.create('Task', 'todo', undefined, { parentId: epic.id });
    const sub = store.create('Sub', 'todo', undefined, { parentId: task.id });
    const loose = store.create('Loose');

    expect(() =>
      store.create('Deeper', 'todo', undefined, { parentId: sub.id }),
    ).toThrow(/subtasks cannot have subtasks/);
    expect(() =>
      store.create('Inner epic', 'todo', undefined, {
        kind: 'epic',
        parentId: epic.id,
      }),
    ).toThrow(/epic cannot sit inside/);
    // A task with subtasks cannot go inside another task.
    expect(() => store.setFields(task.id, { parentId: loose.id })).toThrow(
      /with subtasks/,
    );
    // Nor inside its own subtask.
    expect(() => store.setFields(task.id, { parentId: sub.id })).toThrow(
      TaskError,
    );
    expect(() => store.setFields(epic.id, { parentId: loose.id })).toThrow(
      /epic cannot sit inside/,
    );
    // Its tasks have subtasks, so the epic cannot become a task.
    expect(() => store.setFields(epic.id, { kind: 'task' })).toThrow(
      /only an epic/,
    );
    expect(() =>
      store.setFields(loose.id, {
        parentId: '00000000-0000-4000-8000-000000000000',
      }),
    ).toThrow(/not found/);
    expect(store.get(task.id).parentId).toBe(epic.id);

    // Moving a task without subtasks under another task is fine.
    expect(store.setFields(loose.id, { parentId: task.id }).parentId).toBe(
      task.id,
    );
    expect(store.setFields(loose.id, { parentId: null }).parentId).toBeNull();
    expect(store.setFields(loose.id, { kind: 'epic' }).kind).toBe('epic');
  });

  it('finishes open subtasks with their parent only when asked', () => {
    const epic = store.create('Epic', 'doing', undefined, { kind: 'epic' });
    const a = store.create('A', 'todo', undefined, { parentId: epic.id });
    const b = store.create('B', 'doing', undefined, { parentId: epic.id });
    const a1 = store.create('A1', 'todo', undefined, { parentId: a.id });
    store.create('Other');
    store.create('Done before', 'done');

    store.move(a.id, 'done', 0);
    expect(store.get(a1.id).status).toBe('todo');
    store.move(a.id, 'todo', 0);

    const changed = store.move(epic.id, 'done', 0, undefined, 'done');
    expect(board()).toEqual({
      todo: ['Other'],
      doing: [],
      done: ['Epic', 'Done before', 'A', 'A1', 'B'],
    });
    expect(changed.map((task) => task.title).sort()).toEqual([
      'A',
      'A1',
      'B',
      'Done before',
      'Epic',
      'Other',
    ]);
    // Each changed task is reported once, as it ended up.
    expect(changed.find((task) => task.id === b.id)).toMatchObject({
      status: 'done',
      position: 4,
    });
    expect(store.list().map((task) => task.position)).toEqual([
      0, 0, 1, 2, 3, 4,
    ]);
  });

  it('records when a task was finished, and forgets it when reopened', () => {
    vi.useFakeTimers({ now: new Date('2026-12-09T08:00:00.000Z') });
    try {
      const a = store.create('A');
      const b = store.create('B', 'done');
      expect(a.doneAt).toBeNull();
      expect(b.doneAt).toBe('2026-12-09T08:00:00.000Z');

      vi.setSystemTime(new Date('2026-12-09T09:00:00.000Z'));
      store.move(a.id, 'done', 0);
      expect(store.get(a.id).doneAt).toBe('2026-12-09T09:00:00.000Z');
      // Moving within Done, or shifting under another task, keeps the time.
      vi.setSystemTime(new Date('2026-12-09T10:00:00.000Z'));
      store.move(a.id, 'done', 1);
      expect(store.get(a.id).doneAt).toBe('2026-12-09T09:00:00.000Z');
      expect(store.get(b.id).doneAt).toBe('2026-12-09T08:00:00.000Z');

      store.move(a.id, 'doing', 0);
      expect(store.get(a.id).doneAt).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });
});
