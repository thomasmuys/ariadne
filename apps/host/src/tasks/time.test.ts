import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { TaskStore } from './store.ts';
import { TimeEntryStore, type TimeChange } from './time.ts';

let database: OpenedDatabase;
let tasks: TaskStore;
let time: TimeEntryStore;
let clock: Date;
let changes: TimeChange[];

beforeEach(() => {
  database = openDatabase(':memory:');
  tasks = new TaskStore(database.db);
  clock = new Date('2026-12-10T09:00:00.000Z');
  time = new TimeEntryStore(database.db, { now: () => clock });
  changes = [];
  time.onChange((change) => changes.push(change));
});
afterEach(() => database.close());

/** Moves the clock on by `minutes`. */
function later(minutes: number): void {
  clock = new Date(clock.getTime() + minutes * 60_000);
}

describe('TimeEntryStore', () => {
  it('times a work session on a task', () => {
    const task = tasks.create('Write the design doc');
    expect(time.running()).toBeNull();

    const started = time.start(task.id);
    expect(started).toMatchObject({
      taskId: task.id,
      startedAt: '2026-12-10T09:00:00.000Z',
      endedAt: null,
    });
    expect(time.running()).toEqual({
      entry: started,
      taskKey: 'T-1',
      taskTitle: 'Write the design doc',
    });
    later(25);
    expect(time.stop(started.id)).toMatchObject({
      endedAt: '2026-12-10T09:25:00.000Z',
    });
    expect(time.running()).toBeNull();
    expect(time.list(task.id)).toEqual([
      { ...started, endedAt: '2026-12-10T09:25:00.000Z' },
    ]);
    expect(changes).toEqual([{ taskIds: [task.id] }, { taskIds: [task.id] }]);
  });

  it('runs one timer at a time: starting one stops the other', () => {
    const a = tasks.create('A');
    const b = tasks.create('B');
    const first = time.start(a.id);
    later(10);
    // Starting again on the same task keeps the same timer going.
    expect(time.start(a.id)).toEqual(first);
    const second = time.start(b.id);

    expect(time.running()?.entry).toEqual(second);
    expect(time.list(a.id)).toEqual([
      { ...first, endedAt: '2026-12-10T09:10:00.000Z' },
    ]);
    expect(changes.at(-1)).toEqual({ taskIds: [a.id, b.id] });
    // Stopping an entry that already stopped changes nothing.
    expect(time.stop(first.id).endedAt).toBe('2026-12-10T09:10:00.000Z');
    expect(changes).toHaveLength(2);
  });

  it('ends a timer after its start even when the clock went back', () => {
    const task = tasks.create('A');
    const entry = time.start(task.id);
    later(-5);
    expect(time.stop(entry.id).endedAt).toBe('2026-12-10T09:00:00.001Z');
  });

  it('adds, edits and deletes entries by hand, newest first', () => {
    const task = tasks.create('A');
    const morning = time.add(task.id, {
      startedAt: '2026-12-10T07:00:00.000Z',
      endedAt: '2026-12-10T08:00:00.000Z',
    });
    const yesterday = time.add(task.id, {
      startedAt: '2026-12-09T15:00:00.000Z',
      endedAt: '2026-12-09T15:30:00.000Z',
    });
    expect(time.list(task.id).map((e) => e.id)).toEqual([
      morning.id,
      yesterday.id,
    ]);

    expect(
      time.update(yesterday.id, { endedAt: '2026-12-09T16:00:00.000Z' }),
    ).toEqual({ ...yesterday, endedAt: '2026-12-09T16:00:00.000Z' });
    expect(time.delete(morning.id)).toBe(morning.id);
    expect(time.list(task.id).map((e) => e.id)).toEqual([yesterday.id]);
    expect(changes).toHaveLength(4);
  });

  it('stops a running entry given an end, and never runs a stopped one again', () => {
    const task = tasks.create('A');
    const entry = time.start(task.id);
    later(30);
    time.update(entry.id, {
      startedAt: '2026-12-10T08:50:00.000Z',
      endedAt: '2026-12-10T09:20:00.000Z',
    });
    expect(time.running()).toBeNull();
    expect(time.list(task.id)[0]).toMatchObject({
      startedAt: '2026-12-10T08:50:00.000Z',
      endedAt: '2026-12-10T09:20:00.000Z',
    });
  });

  it('refuses entries that end before they start or start in the future', () => {
    const task = tasks.create('A');
    expect(() =>
      time.add(task.id, {
        startedAt: '2026-12-10T08:00:00.000Z',
        endedAt: '2026-12-10T07:00:00.000Z',
      }),
    ).toThrow('An entry must end after it starts.');
    expect(() =>
      time.add(task.id, {
        startedAt: '2026-12-10T10:00:00.000Z',
        endedAt: '2026-12-10T11:00:00.000Z',
      }),
    ).toThrow('An entry cannot start in the future.');
    const entry = time.add(task.id, {
      startedAt: '2026-12-10T07:00:00.000Z',
      endedAt: '2026-12-10T08:00:00.000Z',
    });
    expect(() =>
      time.update(entry.id, { startedAt: '2026-12-10T08:30:00.000Z' }),
    ).toThrow('An entry must end after it starts.');
    expect(time.list(task.id)).toEqual([entry]);
    expect(changes).toHaveLength(1);
  });

  it('reports missing tasks and entries', () => {
    const missing = '00000000-0000-4000-8000-000000000000';
    expect(() => time.start(missing)).toThrow('Task not found');
    expect(() => time.list(missing)).toThrow('Task not found');
    expect(() => time.stop(missing)).toThrow('Time entry not found');
    expect(() => time.delete(missing)).toThrow('Time entry not found');
    expect(changes).toEqual([]);
  });

  it('drops a task’s entries and its timer with the task', () => {
    const task = tasks.create('A');
    time.start(task.id);
    tasks.delete(task.id);
    expect(time.running()).toBeNull();
    expect(
      database.db.$client
        .prepare('select count(*) as n from time_entries')
        .get(),
    ).toEqual({ n: 0 });
  });
});

describe('TimeEntryStore with tasks', () => {
  it('tells about the running timer’s task when tasks change, and when it goes', () => {
    time.follow(tasks);
    const a = tasks.create('A');
    const b = tasks.create('B');
    expect(changes).toEqual([]);
    time.start(a.id);
    changes = [];
    tasks.rename(a.id, 'A, renamed');
    expect(changes).toEqual([{ taskIds: [a.id] }]);
    tasks.delete(a.id);
    expect(changes.at(-1)).toEqual({ taskIds: [a.id] });
    changes = [];
    tasks.rename(b.id, 'B, renamed');
    expect(changes).toEqual([]);
  });

  it('lets the database hold only one running entry', () => {
    const a = tasks.create('A');
    time.start(a.id);
    const insert = database.db.$client.prepare(
      'insert into time_entries (id, task_id, started_at, ended_at) values (?, ?, ?, null)',
    );
    expect(() =>
      insert.run('second', a.id, '2026-12-10T08:00:00.000Z'),
    ).toThrow(/UNIQUE/);
  });

  it('stores times in one spelling, so they sort by time', () => {
    const a = tasks.create('A');
    time.add(a.id, {
      startedAt: '2026-12-10T08:00:00Z',
      endedAt: '2026-12-10T08:00:00.500Z',
    });
    expect(time.list(a.id)[0]).toMatchObject({
      startedAt: '2026-12-10T08:00:00.000Z',
      endedAt: '2026-12-10T08:00:00.500Z',
    });
  });
});
