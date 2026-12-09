import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { TaskError, TaskStore, type TaskChange } from './tasks.ts';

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
});
