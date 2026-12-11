import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { PageStore } from '../pages.ts';
import { ProjectStore } from '../projects.ts';
import {
  MAX_LABELS,
  TaskError,
  TaskStore,
  type TaskChange,
  type TaskFilter,
} from './store.ts';
import { POSITION_STEP as STEP, type Task } from '@ariadne/contracts';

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

    store.move(a.id, { status: 'todo', index: 2 });
    expect(board().todo).toEqual(['B', 'C', 'A']);

    const changed = store.move(a.id, { status: 'done', index: 0 });
    expect(board()).toEqual({ todo: ['B', 'C'], doing: [], done: ['A', 'X'] });
    // Only the moved task changes: it goes before X.
    expect(changed.map((task) => task.title)).toEqual(['A']);
    expect(store.list().map((task) => task.position)).toEqual([
      STEP,
      2 * STEP,
      -STEP,
      0,
    ]);

    // An index past the end means the end.
    store.move(a.id, { status: 'doing', index: 99 });
    expect(board().doing).toEqual(['A']);
  });

  it('leaves the place of a deleted task empty', () => {
    store.create('A');
    const b = store.create('B');
    store.create('C');
    store.delete(b.id);
    expect(store.list().map((task) => [task.title, task.position])).toEqual([
      ['A', 0],
      ['C', 2 * STEP],
    ]);
    expect(store.create('D').position).toBe(3 * STEP);
  });

  it('moves a task to the top of a long column without touching the rest', () => {
    const column = Array.from({ length: 50 }, (_, at) =>
      store.create(`T${String(at)}`),
    );
    const last = column.at(-1)!;
    expect(store.move(last.id, { status: 'todo', index: 0 })).toMatchObject([
      { id: last.id, position: -STEP },
    ]);
    // Between two others, halving the room each time.
    const changed = store.move(column[0]!.id, { status: 'todo', index: 2 });
    expect(changed).toMatchObject([
      { id: column[0]!.id, position: 1.5 * STEP },
    ]);
    expect(store.indexOf(column[0]!.id)).toBe(2);
    // Dropping it where it already is changes nothing.
    expect(store.move(column[0]!.id, { status: 'todo', index: 2 })).toEqual([]);
  });

  it('spreads out only the tasks near a spot that has no room left', () => {
    ['A', 'B', 'C', 'D', 'E'].forEach((title) => store.create(title));
    const far = store.list().slice(3);
    let spreadOut: Task[] = [];
    // Each move goes between A and the task last put there, halving the room.
    for (let round = 0; round < 40 && spreadOut.length === 0; round += 1) {
      const order = board().todo!;
      const moving = store.list()[2]!;
      const changed = store.move(moving.id, { status: 'todo', index: 1 });
      expect(board().todo).toEqual([
        order[0],
        order[2],
        order[1],
        ...order.slice(3),
      ]);
      if (changed.length > 1) spreadOut = changed;
    }
    expect(spreadOut.length).toBeGreaterThan(1);
    expect(spreadOut.length).toBeLessThanOrEqual(3);
    // D and E are where they were.
    expect(store.list().slice(3)).toEqual(far);
  });

  it('renames tasks and reports missing ones', () => {
    const a = store.create('A');
    expect(store.rename(a.id, 'Better').title).toBe('Better');
    const missing = '00000000-0000-4000-8000-000000000000';
    expect(() => store.rename(missing, 'x')).toThrow(TaskError);
    expect(() => store.move(missing, { status: 'done', index: 0 })).toThrow(
      TaskError,
    );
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
    store.move(task.id, { status: 'todo', index: 0 }, 'me');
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

    const [moved] = store.move(a.id, { status: 'doing', index: 0 });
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

    store.move(a.id, { status: 'done', index: 0 });
    expect(store.get(a1.id).status).toBe('todo');
    store.move(a.id, { status: 'todo', index: 0 });

    const changed = store.move(epic.id, {
      status: 'done',
      index: 0,
      subtasks: 'done',
    });
    expect(board()).toEqual({
      todo: ['Other'],
      doing: [],
      done: ['Epic', 'Done before', 'A', 'A1', 'B'],
    });
    expect(changed.map((task) => task.title).sort()).toEqual([
      'A',
      'A1',
      'B',
      'Epic',
    ]);
    // Each changed task is reported once, as it ended up.
    expect(changed.find((task) => task.id === b.id)).toMatchObject({
      status: 'done',
      position: 3 * STEP,
    });
    expect(store.list().map((task) => task.position)).toEqual([
      2 * STEP,
      -STEP,
      0,
      STEP,
      2 * STEP,
      3 * STEP,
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
      store.move(a.id, { status: 'done', index: 0 });
      expect(store.get(a.id).doneAt).toBe('2026-12-09T09:00:00.000Z');
      // Moving within Done, or shifting under another task, keeps the time.
      vi.setSystemTime(new Date('2026-12-09T10:00:00.000Z'));
      store.move(a.id, { status: 'done', index: 1 });
      expect(store.get(a.id).doneAt).toBe('2026-12-09T09:00:00.000Z');
      expect(store.get(b.id).doneAt).toBe('2026-12-09T08:00:00.000Z');

      store.move(a.id, { status: 'doing', index: 0 });
      expect(store.get(a.id).doneAt).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('finds tasks by key in any form or by id, and says which is missing', () => {
    store.create('A');
    const b = store.create('B');
    expect(store.find('t-02').id).toBe(b.id);
    expect(store.find(` ${b.id} `).key).toBe('T-2');
    expect(() => store.find('T-9')).toThrow('No task T-9');
    expect(() => store.find('nope')).toThrow('No task nope');
  });

  it('searches keys, titles and descriptions, a key matching only itself', () => {
    const one = store.create('Spawn waves');
    store.writeDescription(one.id, (doc) =>
      doc.getXmlFragment('content').insert(0, [new Y.XmlText('enemy timing')]),
    );
    for (let i = 2; i <= 10; i += 1) store.create(`Task ${i}`);
    const titles = (query: string, limit = 10) =>
      store.search(query, { limit }).map((task) => task.title);
    expect(titles('waves ENEMY')).toEqual(['Spawn waves']);
    expect(titles('T-1')).toEqual(['Spawn waves']);
    expect(titles('task', 2)).toEqual(['Task 10', 'Task 9']);
    expect(titles('enemy missing')).toEqual([]);
    expect(
      store.readDescription(one.id, (doc) =>
        doc.getXmlFragment('content').toString(),
      ),
    ).toBe('enemy timing');
  });

  it('keeps a search to a project and to when tasks last changed', () => {
    const pages = new PageStore(database.db);
    const projectId = new ProjectStore(database.db, pages, store).create(
      'Game',
    ).id;
    const old = store.add('Old plan', { status: 'done' });
    const recent = store.add('Recent plan', { projectId });
    const setChanged = (id: string, at: string) =>
      database.db.$client
        .prepare('UPDATE tasks SET updated_at = ? WHERE id = ?')
        .run(at, id);
    setChanged(old.id, '2026-12-01T09:00:00.000Z');
    setChanged(recent.id, '2026-12-08T09:00:00.000Z');
    const titles = (query: string, scope: object = {}) =>
      store.search(query, { limit: 10, ...scope }).map((task) => task.title);
    expect(titles('plan', { projectId })).toEqual(['Recent plan']);
    expect(titles('plan', { after: '2026-12-05T00:00:00Z' })).toEqual([
      'Recent plan',
    ]);
    expect(titles('plan', { before: '2026-12-05T00:00:00Z' })).toEqual([
      'Old plan',
    ]);
    expect(titles('T-1', { after: '2026-12-05T00:00:00Z' })).toEqual([]);
    // No words: the latest changed, open ones first.
    expect(titles('')).toEqual(['Recent plan', 'Old plan']);
    expect(titles('', { before: '2026-12-05T00:00:00Z' })).toEqual([
      'Old plan',
    ]);
  });

  it('lists tasks by status, priority, label and what they sit inside', () => {
    const epic = store.create('Epic', 'todo', undefined, { kind: 'epic' });
    const inside = store.create('Inside', 'doing', undefined, {
      parentId: epic.id,
    });
    store.create('Done', 'done');
    const urgent = store.add('Urgent', { priority: 'high', labels: ['Bug'] });
    const today = '2026-12-10';
    const titles = (filter: Partial<TaskFilter>) =>
      store.list({ today, ...filter }).map((task) => task.title);
    expect(titles({ status: 'open' })).toEqual(['Epic', 'Urgent', 'Inside']);
    expect(titles({ status: 'done' })).toEqual(['Done']);
    expect(titles({ priority: 'high' })).toEqual(['Urgent']);
    expect(titles({ labelId: urgent.labels[0] })).toEqual(['Urgent']);
    expect(titles({ insideId: epic.id })).toEqual(['Inside']);
    expect(titles({ status: 'all' })).toHaveLength(4);
    store.setFields(inside.id, { dueDate: '2026-12-09' });
    expect(titles({ due: 'overdue' })).toEqual(['Inside']);
    expect(titles({ due: 'none', status: 'open' })).toEqual(['Epic', 'Urgent']);
    expect(
      titles({ projectId: '00000000-0000-4000-8000-000000000000' }),
    ).toEqual([]);
    expect(store.openInside(epic.id).map((task) => task.id)).toEqual([
      inside.id,
    ]);
  });

  it('adds a task with fields and named labels, telling listeners once', () => {
    const existing = store.createLabel('Bug');
    const changes: TaskChange[] = [];
    store.onChange((change) => changes.push(change));
    const task = store.add(
      'Fix it',
      {
        status: 'doing',
        priority: 'low',
        dueDate: '2026-12-11',
        labels: ['bug', 'UI'],
      },
      'agent',
    );
    expect(task).toMatchObject({
      status: 'doing',
      priority: 'low',
      dueDate: '2026-12-11',
    });
    expect(task.labels).toHaveLength(2);
    expect(task.labels).toContain(existing.id);
    expect(changes).toEqual([{ kind: 'list', origin: 'agent' }]);
  });

  it('keeps a moved task in place, or sends it to the end, without an index', () => {
    const a = store.create('A');
    store.create('B');
    store.create('C', 'doing');
    expect(store.move(a.id, { status: 'todo' })).toEqual([]);
    store.move(a.id, { status: 'doing' });
    expect(board()).toEqual({ todo: ['B'], doing: ['C', 'A'], done: [] });
  });

  it('takes a task out of its parent when it becomes an epic', () => {
    const epic = store.create('Epic', 'todo', undefined, { kind: 'epic' });
    const task = store.create('Task', 'todo', undefined, { parentId: epic.id });
    expect(store.setFields(task.id, { kind: 'epic' })).toMatchObject({
      kind: 'epic',
      parentId: null,
    });
  });
});
