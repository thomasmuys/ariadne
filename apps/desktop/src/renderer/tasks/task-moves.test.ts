// @vitest-environment happy-dom
import { POSITION_STEP as STEP, type Task } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { dropIndex, groupByStatus, planMove } from './task-moves.ts';
import { task } from './tasks-test-setup.ts';

describe('groupByStatus', () => {
  it('splits tasks by status in position order', () => {
    const b = task('B', 'todo', 1);
    const a = task('A', 'todo', 0);
    const c = task('C', 'done', 0);
    expect(groupByStatus([b, c, a])).toEqual({
      todo: [a, b],
      doing: [],
      done: [c],
    });
  });
});

describe('planMove', () => {
  const titles = (tasks: Task[]) => {
    const columns = groupByStatus(tasks);
    return {
      todo: columns.todo.map((t) => t.title),
      doing: columns.doing.map((t) => t.title),
      done: columns.done.map((t) => t.title),
    };
  };

  it('places tasks the way the host does', () => {
    const a = task('A', 'todo', 0);
    const start = [a, task('B', 'todo', 1), task('C', 'todo', 2)];
    const x = task('X', 'done', 0);
    let tasks = planMove([...start, x], a.id, 'todo', 2);
    expect(titles(tasks).todo).toEqual(['B', 'C', 'A']);

    tasks = planMove(tasks, a.id, 'done', 0);
    expect(titles(tasks)).toEqual({
      todo: ['B', 'C'],
      doing: [],
      done: ['A', 'X'],
    });
    // Only the moved task changes: it goes before X.
    expect(tasks.map((t) => t.position)).toEqual([-STEP, 1, 2, 0]);
    // Tasks that did not move keep their object.
    expect(planMove(tasks, a.id, 'done', 0)).toEqual(tasks);
    expect(planMove(tasks, a.id, 'done', 0)[3]).toBe(tasks[3]);

    // An index past the end means the end.
    expect(titles(planMove(tasks, a.id, 'doing', 99)).doing).toEqual(['A']);
  });

  it('spreads a column out when two neighbours leave no room', () => {
    const a = task('A', 'todo', 0);
    const b = task('B', 'todo', 1);
    const c = task('C', 'todo', 2);
    const tasks = planMove([a, b, c], c.id, 'todo', 1);
    expect(titles(tasks).todo).toEqual(['A', 'C', 'B']);
    expect(tasks.map((t) => t.position)).toEqual([0, 2 * STEP, STEP]);
    // With room, the next move between them changes one task.
    const again = planMove(tasks, a.id, 'todo', 1);
    expect(titles(again).todo).toEqual(['C', 'A', 'B']);
    expect(again.filter((t, i) => t !== tasks[i])).toEqual([
      { ...tasks[0], position: 1.5 * STEP },
    ]);
  });
});

describe('dropIndex', () => {
  it('counts the cards whose middle is above the pointer', () => {
    expect(dropIndex([], 50)).toBe(0);
    expect(dropIndex([10, 30, 50], 5)).toBe(0);
    expect(dropIndex([10, 30, 50], 31)).toBe(2);
    expect(dropIndex([10, 30, 50], 90)).toBe(3);
  });
});
