import type { Task } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { BulkTaskChanges } from './bulk.ts';
import { TaskStore } from './store.ts';

let database: OpenedDatabase;
let tasks: TaskStore;
let bulk: BulkTaskChanges;

beforeEach(() => {
  database = openDatabase(':memory:');
  tasks = new TaskStore(database.db);
  bulk = new BulkTaskChanges({ db: database.db, tasks });
});
afterEach(() => database.close());

const make = (...titles: string[]): Task[] =>
  titles.map((title) => tasks.create(title));
const keys = (list: readonly Task[]) => list.map((task) => task.title);
const lists = (day: string) => {
  const { planned, fromYesterday } = tasks.today.lists(day);
  return { planned: keys(planned), fromYesterday: keys(fromYesterday) };
};

describe('Today', () => {
  it('starts empty, and keeps the order tasks were put in', () => {
    const [a, b, c] = make('A', 'B', 'C');
    expect(lists('2026-12-11')).toEqual({ planned: [], fromYesterday: [] });
    tasks.today.plan([c!.id, a!.id], { day: '2026-12-11' });
    tasks.today.plan([b!.id], { day: '2026-12-11', index: 1 });
    expect(lists('2026-12-11').planned).toEqual(['C', 'B', 'A']);
    expect(tasks.get(b!.id).today).toEqual({ day: '2026-12-11', position: 1 });
  });

  it('moves a task within Today, and clamps a place past the end', () => {
    const all = make('A', 'B', 'C');
    const ids = all.map((task) => task.id);
    tasks.today.plan(ids, { day: '2026-12-11' });
    tasks.today.plan([ids[2]!], { day: '2026-12-11', index: 0 });
    expect(lists('2026-12-11').planned).toEqual(['C', 'A', 'B']);
    tasks.today.plan([ids[2]!], { day: '2026-12-11', index: 99 });
    expect(lists('2026-12-11').planned).toEqual(['A', 'B', 'C']);
  });

  it('reports only the tasks it changed, and tells listeners once', () => {
    const [a, b] = make('A', 'B');
    tasks.today.plan([a!.id, b!.id], { day: '2026-12-11' });
    let told = 0;
    tasks.onChange(() => (told += 1));
    expect(tasks.today.plan([a!.id], { day: '2026-12-11', index: 0 })).toEqual(
      [],
    );
    expect(told).toBe(0);
    const changed = tasks.today.plan([b!.id], { day: '2026-12-11', index: 0 });
    expect(keys(changed).sort()).toEqual(['A', 'B']);
    expect(told).toBe(1);
  });

  it('shows unfinished tasks of earlier days under From yesterday, until kept or cleared', () => {
    const [a, b, c] = make('A', 'B', 'C');
    tasks.today.plan([a!.id, b!.id, c!.id], { day: '2026-12-10' });
    tasks.move(b!.id, { status: 'done' });
    expect(lists('2026-12-10').planned).toEqual(['A', 'B', 'C']);
    // The next day: B was done, so it stays behind with its day.
    expect(lists('2026-12-11')).toEqual({
      planned: [],
      fromYesterday: ['A', 'C'],
    });
    tasks.today.plan([c!.id], { day: '2026-12-11' });
    expect(lists('2026-12-11')).toEqual({
      planned: ['C'],
      fromYesterday: ['A'],
    });
    expect(keys(tasks.today.leave([a!.id, b!.id]))).toEqual(['A', 'B']);
    expect(lists('2026-12-11')).toEqual({ planned: ['C'], fromYesterday: [] });
    expect(tasks.today.leave([a!.id])).toEqual([]);
  });

  it('refuses a task that does not exist, changing nothing', () => {
    const [a] = make('A');
    expect(() =>
      tasks.today.plan([a!.id, crypto.randomUUID()], { day: '2026-12-11' }),
    ).toThrow('Task not found');
    expect(tasks.get(a!.id).today).toBeNull();
  });

  it('leaves the copy a repeating task makes out of Today', () => {
    const task = tasks.add('Water plants', {
      dueDate: '2026-12-11',
      repeat: { rule: 'daily', from: 'due' },
    });
    tasks.today.plan([task.id], { day: '2026-12-11' });
    const [, copy] = tasks.move(task.id, { status: 'done' });
    expect(copy?.today).toBeNull();
    expect(tasks.get(task.id).today?.day).toBe('2026-12-11');
  });

  it('keeps its place in Today through the trash', () => {
    const [a] = make('A');
    tasks.today.plan([a!.id], { day: '2026-12-11' });
    tasks.trash.put([a!.id]);
    tasks.trash.untrash([a!.id]);
    expect(tasks.get(a!.id).today).toEqual({ day: '2026-12-11', position: 0 });
  });
});

describe('Today in changes to several tasks', () => {
  it('adds and removes, keeps a task already there in place, and undoes', () => {
    const [a, b, c] = make('A', 'B', 'C');
    tasks.today.plan([b!.id, a!.id], { day: '2026-12-11' });
    const added = bulk.change([a!.id, c!.id], {
      field: 'today',
      on: true,
      day: '2026-12-11',
    });
    // A was there already; only C comes in, at the end.
    expect(lists('2026-12-11').planned).toEqual(['B', 'A', 'C']);
    expect(keys(added.changed)).toEqual(['C']);
    bulk.undo(added.undo!);
    expect(lists('2026-12-11').planned).toEqual(['B', 'A']);

    const removed = bulk.change([a!.id, b!.id], {
      field: 'today',
      on: false,
      day: '2026-12-11',
    });
    expect(lists('2026-12-11').planned).toEqual([]);
    bulk.undo(removed.undo!);
    expect(lists('2026-12-11').planned).toEqual(['B', 'A']);
  });

  it('keeps tasks from yesterday for today, and undo puts them back', () => {
    const [a] = make('A');
    tasks.today.plan([a!.id], { day: '2026-12-10' });
    const kept = bulk.change([a!.id], {
      field: 'today',
      on: true,
      day: '2026-12-11',
    });
    expect(lists('2026-12-11')).toEqual({ planned: ['A'], fromYesterday: [] });
    bulk.undo(kept.undo!);
    expect(lists('2026-12-11')).toEqual({ planned: [], fromYesterday: ['A'] });
  });

  it('puts a task back at its place among the others after a reorder since', () => {
    const [a, b, x] = make('A', 'B', 'X');
    tasks.today.plan([a!.id, b!.id], { day: '2026-12-11' });
    const added = bulk.change([x!.id], {
      field: 'today',
      on: true,
      day: '2026-12-11',
    });
    tasks.today.plan([b!.id], { day: '2026-12-11', index: 0 });
    expect(lists('2026-12-11').planned).toEqual(['B', 'A', 'X']);
    bulk.undo(added.undo!);
    expect(lists('2026-12-11').planned).toEqual(['B', 'A']);

    const removed = bulk.change([a!.id, x!.id], {
      field: 'today',
      on: false,
      day: '2026-12-11',
    });
    tasks.today.plan([x!.id], { day: '2026-12-11' });
    tasks.today.plan([b!.id], { day: '2026-12-11', index: 1 });
    expect(lists('2026-12-11').planned).toEqual(['X', 'B']);
    bulk.undo(removed.undo!);
    // A goes back to second place, where it stood; X, planned again
    // since, stays.
    expect(lists('2026-12-11').planned).toEqual(['X', 'A', 'B']);
  });

  it('lists no done task from an earlier day', () => {
    const [a, b] = make('A', 'B');
    tasks.today.plan([a!.id, b!.id], { day: '2026-12-10' });
    tasks.move(a!.id, { status: 'done' });
    expect(lists('2026-12-11')).toEqual({ planned: [], fromYesterday: ['B'] });
  });
});
