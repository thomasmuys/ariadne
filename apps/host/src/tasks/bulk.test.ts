import { POSITION_STEP as STEP, type TaskRepeat } from '@ariadne/contracts';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { tasks as tasksTable } from '../db/schema.ts';
import { PageStore } from '../pages.ts';
import { ProjectStore } from '../projects.ts';
import { BulkTaskChanges } from './bulk.ts';
import { TaskStore, type TaskChange } from './store.ts';

let database: OpenedDatabase;
let tasks: TaskStore;
let projects: ProjectStore;
let bulk: BulkTaskChanges;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 10, 15));
  database = openDatabase(':memory:');
  tasks = new TaskStore(database.db);
  projects = new ProjectStore(database.db, new PageStore(database.db), tasks);
  bulk = new BulkTaskChanges({ db: database.db, tasks });
});
afterEach(() => {
  database.close();
  vi.useRealTimers();
});

/** Moves the clock on, so later writes get later times. */
const later = () => vi.advanceTimersByTime(1000);

const field = <K extends keyof ReturnType<TaskStore['get']>>(
  ids: string[],
  key: K,
) => ids.map((id) => tasks.get(id)[key]);

describe('BulkTaskChanges', () => {
  it('sets the priority of three tasks, and one undo puts them back', () => {
    const a = tasks.add('Art', { priority: 'low' }).id;
    const b = tasks.add('Build', { priority: 'high' }).id;
    const c = tasks.add('Copy').id;
    const other = tasks.add('Other', { priority: 'low' }).id;
    later();

    const result = bulk.change([a, b, c], {
      field: 'priority',
      priority: 'urgent',
    });

    expect(field([a, b, c, other], 'priority')).toEqual([
      'urgent',
      'urgent',
      'urgent',
      'low',
    ]);
    expect(result.changed.map((t) => t.title).sort()).toEqual([
      'Art',
      'Build',
      'Copy',
    ]);
    expect(result.undo).not.toBeNull();

    later();
    bulk.undo(result.undo!);
    expect(field([a, b, c, other], 'priority')).toEqual([
      'low',
      'high',
      'none',
      'low',
    ]);
  });

  it('tells listeners once, and not the client that made it', () => {
    const a = tasks.add('A').id;
    const b = tasks.add('B').id;
    const heard: TaskChange[] = [];
    tasks.onChange((change) => heard.push(change));
    bulk.change([a, b], { field: 'dueDate', dueDate: '2026-12-24' }, 'me');
    expect(heard).toEqual([{ kind: 'list', origin: 'me' }]);
  });

  it('refuses the whole change when one task cannot take it', () => {
    const names = Array.from({ length: 20 }, (_, i) => `L${i}`);
    const extra = tasks.createLabel('Extra').id;
    const first = tasks.add('First').id;
    const full = tasks.add('Full', { labels: names });
    expect(() =>
      bulk.change([first, full.id], {
        field: 'label',
        labelId: extra,
        on: true,
      }),
    ).toThrow(new RegExp(`^${full.key}: `));
    // The first task had taken it; it rolled back with the rest.
    expect(tasks.get(first).labels).toEqual([]);
  });

  it('refuses tasks that are gone', () => {
    const a = tasks.add('A').id;
    const b = tasks.add('B').id;
    tasks.delete(b);
    expect(() =>
      bulk.change([a, b], { field: 'priority', priority: 'high' }),
    ).toThrow(/deleted meanwhile/);
    expect(tasks.get(a).priority).toBe('none');
  });

  it('moves tasks to the end of a status in their order, and back on undo', () => {
    const [a, b, c, d] = ['A', 'B', 'C', 'D'].map((t) => tasks.add(t).id) as [
      string,
      string,
      string,
      string,
    ];
    const done = tasks.add('Done before', { status: 'done' }).id;
    later();
    // Named out of order: the board's order decides.
    const { undo } = bulk.change([c, a], { field: 'status', status: 'done' });
    const order = (status: string) =>
      tasks
        .list()
        .filter((t) => t.status === status)
        .map((t) => t.title);
    expect(order('done')).toEqual(['Done before', 'A', 'C']);
    expect(order('todo')).toEqual(['B', 'D']);

    later();
    bulk.undo(undo!);
    expect(order('todo')).toEqual(['A', 'B', 'C', 'D']);
    expect(order('done')).toEqual(['Done before']);
    expect(tasks.get(done).status).toBe('done');
    // B and D never moved.
    expect(tasks.get(d).position).toBe(3 * STEP);
    expect(tasks.get(b).position).toBe(STEP);
  });

  it('puts moved tasks back at their places after the column was spread out', () => {
    // Positions 0, 1, 2… as an older version left them: no room inside.
    const ids = ['A', 'B', 'C', 'D'].map((t) => tasks.add(t).id);
    ids.forEach((id, at) => {
      database.db
        .update(tasksTable)
        .set({ position: at })
        .where(eq(tasksTable.id, id))
        .run();
    });
    const { undo } = bulk.change([ids[3]!], {
      field: 'status',
      status: 'done',
    });
    // Moving C between A and B spreads the column out.
    tasks.move(ids[2]!, { status: 'todo', index: 1 });
    const titles = () => tasks.list().map((t) => t.title);
    expect(titles()).toEqual(['A', 'C', 'B', 'D']);
    bulk.undo(undo!);
    expect(titles()).toEqual(['A', 'C', 'B', 'D']);
    expect(tasks.get(ids[3]!).status).toBe('todo');
  });

  it('leaves open subtasks open when their parent moves to Done', () => {
    const parent = tasks.add('Parent').id;
    const child = tasks.add('Child', { parentId: parent }).id;
    bulk.change([parent], { field: 'status', status: 'done' });
    expect(field([parent, child], 'status')).toEqual(['done', 'todo']);
  });

  it('undoes the copies finished repeating tasks left behind', () => {
    const weekly: TaskRepeat = { rule: 'weekly', days: ['thu'], from: 'due' };
    const a = tasks.add('Playtest', { repeat: weekly, dueDate: '2026-12-10' });
    later();
    const { changed, undo } = bulk.change([a.id], {
      field: 'status',
      status: 'done',
    });
    expect(changed.map((t) => t.status).sort()).toEqual(['done', 'todo']);
    expect(tasks.list()).toHaveLength(2);

    later();
    bulk.undo(undo!);
    expect(tasks.list().map((t) => [t.title, t.status])).toEqual([
      ['Playtest', 'todo'],
    ]);
    expect(tasks.get(a.id).repeat).toEqual(weekly);
  });

  it('adds a label to each task, and takes it off', () => {
    const bug = tasks.createLabel('Bug').id;
    const ui = tasks.createLabel('UI').id;
    const a = tasks.add('A', { labels: ['UI'] }).id;
    const b = tasks.add('B', { labels: ['Bug'] }).id;

    const added = bulk.change([a, b], {
      field: 'label',
      labelId: bug,
      on: true,
    });
    expect(field([a, b], 'labels')).toEqual([[bug, ui], [bug]]);
    // B had it already.
    expect(added.changed.map((t) => t.id)).toEqual([a]);

    bulk.change([a, b], { field: 'label', labelId: bug, on: false });
    expect(field([a, b], 'labels')).toEqual([[ui], []]);
  });

  it('moves tasks to another project with their subtasks, and back', () => {
    const game = projects.create('Game').id;
    const site = projects.create('Site').id;
    const parent = tasks.add('Parent', { projectId: game }).id;
    const child = tasks.add('Child', { parentId: parent }).id;
    const loose = tasks.add('Loose').id;
    later();

    const { undo } = bulk.change([child, parent, loose], {
      field: 'project',
      projectId: site,
    });
    expect(field([parent, child, loose], 'projectId')).toEqual([
      site,
      site,
      site,
    ]);
    expect(tasks.get(child).parentId).toBe(parent);

    later();
    bulk.undo(undo!);
    expect(field([parent, child, loose], 'projectId')).toEqual([
      game,
      game,
      null,
    ]);
    expect(tasks.get(child).parentId).toBe(parent);
  });

  it('keeps a subtask in its parent when both move, whatever their order', () => {
    const game = projects.create('Game').id;
    const site = projects.create('Site').id;
    const parent = tasks.add('Parent', { projectId: game, status: 'doing' }).id;
    // In To do, so the board's order meets it before its parent.
    const child = tasks.add('Child', { parentId: parent }).id;
    bulk.change([parent, child], { field: 'project', projectId: site });
    expect(field([parent, child], 'projectId')).toEqual([site, site]);
    expect(tasks.get(child).parentId).toBe(parent);
  });

  it('leaves alone what changed again since, and undoes only once', () => {
    const a = tasks.add('A', { priority: 'low' }).id;
    const b = tasks.add('B', { priority: 'low' }).id;
    const { undo } = bulk.change([a, b], {
      field: 'priority',
      priority: 'high',
    });
    tasks.setFields(b, { priority: 'urgent' });
    bulk.undo(undo!);
    expect(field([a, b], 'priority')).toEqual(['low', 'urgent']);
    expect(() => bulk.undo(undo!)).toThrow(/can no longer be undone/);
  });

  it('skips tasks deleted since on undo', () => {
    const a = tasks.add('A', { priority: 'low' }).id;
    const b = tasks.add('B', { priority: 'low' }).id;
    const { undo } = bulk.change([a, b], {
      field: 'priority',
      priority: 'high',
    });
    tasks.delete(b);
    bulk.undo(undo!);
    expect(tasks.get(a).priority).toBe('low');
  });

  it('gives no undo when nothing changed', () => {
    const a = tasks.add('A', { priority: 'high' }).id;
    expect(bulk.change([a], { field: 'priority', priority: 'high' })).toEqual({
      changed: [],
      undo: null,
    });
  });

  it('keeps only the last twenty undos', () => {
    const a = tasks.add('A').id;
    const undos = Array.from(
      { length: 21 },
      (_, i) =>
        bulk.change([a], {
          field: 'dueDate',
          dueDate: `2026-12-${String(i + 1).padStart(2, '0')}`,
        }).undo!,
    );
    expect(() => bulk.undo(undos[0]!)).toThrow(/can no longer be undone/);
    bulk.undo(undos[20]!);
    expect(tasks.get(a).dueDate).toBe('2026-12-20');
  });

  it('moves several tasks to the trash at once, with the tasks inside them', () => {
    const parent = tasks.add('Parent').id;
    const child = tasks.add('Child', { parentId: parent }).id;
    const other = tasks.add('Other').id;
    const keep = tasks.add('Keep').id;
    const { deleted, trashed } = bulk.delete([other, child, parent]);
    expect(deleted.sort()).toEqual([parent, child, other].sort());
    // The child goes with its parent, not as an entry of its own.
    expect(trashed.sort()).toEqual([parent, other].sort());
    expect(tasks.list().map((t) => t.title)).toEqual(['Keep']);
    // Deleting moves no other task.
    expect(tasks.get(keep).position).toBe(3 * STEP);
    tasks.trash.untrash(trashed);
    expect(tasks.list().map((t) => t.title)).toEqual([
      'Parent',
      'Child',
      'Other',
      'Keep',
    ]);
    expect(tasks.get(child).parentId).toBe(parent);
  });
});
