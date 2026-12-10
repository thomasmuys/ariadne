import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { TaskStore, type TaskChange } from './store.ts';

let database: OpenedDatabase;
let tasks: TaskStore;
let changes: TaskChange[];

beforeEach(() => {
  database = openDatabase(':memory:');
  tasks = new TaskStore(database.db);
  changes = [];
  tasks.onChange((change) => changes.push(change));
});
afterEach(() => database.close());

const twoWeeks = {
  name: 'Sprint 1',
  startDate: '2026-12-14',
  endDate: '2026-12-27',
};

describe('sprints', () => {
  it('plans a sprint, pulls tasks in and closes it, carrying two tasks over', () => {
    const first = tasks.sprints.create(twoWeeks, 'app');
    const next = tasks.sprints.create({
      name: 'Sprint 2',
      startDate: '2026-12-28',
      endDate: '2027-01-10',
    });
    const done = tasks.create('Ship it');
    const doing = tasks.create('Test it');
    const todo = tasks.create('Write it');
    for (const task of [done, doing, todo]) {
      expect(tasks.setFields(task.id, { sprintId: first.id }).sprintId).toBe(
        first.id,
      );
    }
    tasks.move(done.id, { status: 'done', index: 0 });
    tasks.move(doing.id, { status: 'doing', index: 0 });

    changes = [];
    const closed = tasks.sprints.close(first.id, next.id, 'app');

    expect(closed.carried).toBe(2);
    expect(closed.sprint.closedAt).not.toBeNull();
    expect(tasks.get(done.id).sprintId).toBe(first.id);
    expect(tasks.get(doing.id).sprintId).toBe(next.id);
    expect(tasks.get(todo.id).sprintId).toBe(next.id);
    expect(changes).toEqual([{ kind: 'list', origin: 'app' }]);
    expect(
      tasks.sprints.list().map((s) => [s.name, s.closedAt !== null]),
    ).toEqual([
      ['Sprint 1', true],
      ['Sprint 2', false],
    ]);
  });

  it('closes a sprint into the backlog', () => {
    const sprint = tasks.sprints.create(twoWeeks);
    const task = tasks.create('Left over');
    tasks.setFields(task.id, { sprintId: sprint.id });

    expect(tasks.sprints.close(sprint.id, null).carried).toBe(1);
    expect(tasks.get(task.id).sprintId).toBeNull();
  });

  it('lists sprints by first day', () => {
    tasks.sprints.create({
      ...twoWeeks,
      name: 'Later',
      startDate: '2027-01-04',
      endDate: '2027-01-17',
    });
    tasks.sprints.create(twoWeeks);
    expect(tasks.sprints.list().map((sprint) => sprint.name)).toEqual([
      'Sprint 1',
      'Later',
    ]);
  });

  it('refuses dates that end before they start', () => {
    expect(() =>
      tasks.sprints.create({ ...twoWeeks, endDate: '2026-12-13' }),
    ).toThrow('A sprint must end on or after the day it starts.');
    const sprint = tasks.sprints.create(twoWeeks);
    expect(() =>
      tasks.sprints.update(sprint.id, { startDate: '2026-12-28' }),
    ).toThrow('A sprint must end on or after the day it starts.');
    expect(tasks.sprints.update(sprint.id, { name: 'Launch' })).toMatchObject({
      name: 'Launch',
      startDate: '2026-12-14',
      endDate: '2026-12-27',
    });
  });

  it('keeps a closed sprint as it is', () => {
    const sprint = tasks.sprints.create(twoWeeks);
    const other = tasks.sprints.create({ ...twoWeeks, name: 'Sprint 2' });
    const task = tasks.create('Late');
    tasks.sprints.close(sprint.id, null);

    expect(() => tasks.setFields(task.id, { sprintId: sprint.id })).toThrow(
      'Sprint 1 is closed.',
    );
    expect(() => tasks.sprints.update(sprint.id, { name: 'Again' })).toThrow(
      'Sprint 1 is closed.',
    );
    expect(() => tasks.sprints.close(sprint.id, null)).toThrow(
      'Sprint 1 is closed.',
    );
    expect(() => tasks.sprints.close(other.id, sprint.id)).toThrow(
      'Sprint 1 is closed.',
    );
    expect(() => tasks.sprints.close(other.id, other.id)).toThrow(
      'Pick another sprint for the tasks left over.',
    );
  });

  it('brings open subtasks along and keeps epics out', () => {
    const sprint = tasks.sprints.create(twoWeeks);
    const epic = tasks.create('Launch', 'todo', undefined, { kind: 'epic' });
    const parent = tasks.create('Site', 'todo', undefined, {
      parentId: epic.id,
    });
    const open = tasks.create('Copy', 'todo', undefined, {
      parentId: parent.id,
    });
    const finished = tasks.create('Logo', 'done', undefined, {
      parentId: parent.id,
    });

    expect(() => tasks.setFields(epic.id, { sprintId: sprint.id })).toThrow(
      'An epic cannot be in a sprint; put its tasks in one instead.',
    );
    tasks.setFields(parent.id, { sprintId: sprint.id });
    expect(tasks.get(open.id).sprintId).toBe(sprint.id);
    expect(tasks.get(finished.id).sprintId).toBeNull();

    // Back to the backlog, its open subtask too.
    tasks.setFields(parent.id, { sprintId: null });
    expect(tasks.get(open.id).sprintId).toBeNull();

    // Becoming an epic leaves the sprint.
    tasks.setFields(open.id, { sprintId: sprint.id });
    expect(tasks.setFields(open.id, { kind: 'epic' })).toMatchObject({
      kind: 'epic',
      sprintId: null,
    });
  });

  it("puts a new or moved subtask in its task's sprint", () => {
    const sprint = tasks.sprints.create(twoWeeks);
    const parent = tasks.create('Site');
    tasks.setFields(parent.id, { sprintId: sprint.id });

    const added = tasks.create('Copy', 'todo', undefined, {
      parentId: parent.id,
    });
    expect(added.sprintId).toBe(sprint.id);
    const loose = tasks.create('Logo');
    expect(tasks.setFields(loose.id, { parentId: parent.id }).sprintId).toBe(
      sprint.id,
    );
    // Asked for the backlog along the way: it stays there.
    const other = tasks.create('Favicon');
    expect(
      tasks.setFields(other.id, { parentId: parent.id, sprintId: null })
        .sprintId,
    ).toBeNull();
  });

  it('puts a reopened task from a closed sprint back in the backlog', () => {
    const sprint = tasks.sprints.create(twoWeeks);
    const task = tasks.create('Ship it');
    tasks.setFields(task.id, { sprintId: sprint.id });
    tasks.move(task.id, { status: 'done', index: 0 });
    tasks.sprints.close(sprint.id, null);
    expect(tasks.get(task.id).sprintId).toBe(sprint.id);

    const [moved] = tasks.move(task.id, { status: 'todo', index: 0 });
    expect(moved?.sprintId).toBeNull();
    expect(tasks.get(task.id).sprintId).toBeNull();
  });

  it('puts the tasks of a deleted sprint back in the backlog', () => {
    const sprint = tasks.sprints.create(twoWeeks);
    const task = tasks.create('Orphan');
    tasks.setFields(task.id, { sprintId: sprint.id });

    expect(tasks.sprints.delete(sprint.id)).toBe(sprint.id);
    expect(tasks.get(task.id).sprintId).toBeNull();
    expect(tasks.sprints.list()).toEqual([]);
    expect(() => tasks.sprints.delete(sprint.id)).toThrow('Sprint not found');
  });

  it('refuses a sprint that does not exist', () => {
    const task = tasks.create('Lost');
    expect(() =>
      tasks.setFields(task.id, {
        sprintId: '00000000-0000-4000-8000-000000000000',
      }),
    ).toThrow('Sprint not found');
  });
});
