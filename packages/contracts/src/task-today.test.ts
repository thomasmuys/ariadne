import { describe, expect, it } from 'vitest';
import { inToday, todayCount, todayLists } from './task-today.ts';
import type { Task, TaskStatus } from './tasks.ts';

let number = 0;
function task(
  title: string,
  today: Task['today'],
  status: TaskStatus = 'todo',
): Task {
  number += 1;
  return {
    id: crypto.randomUUID(),
    key: `T-${number}`,
    title,
    status,
    position: 0,
    priority: 'none',
    dueDate: null,
    labels: [],
    kind: 'task',
    parentId: null,
    doneAt: null,
    projectId: null,
    sprintId: null,
    fieldValues: {},
    blockedBy: [],
    repeat: null,
    remindAt: null,
    fromRun: null,
    today,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
  };
}

const titles = (list: readonly Task[]) => list.map((t) => t.title);

describe('todayLists', () => {
  const tasks = [
    task('Not chosen', null),
    task('Second', { day: '2026-12-11', position: 1 }),
    task('Done today', { day: '2026-12-11', position: 2 }, 'done'),
    task('First', { day: '2026-12-11', position: 0 }),
    task('Late Monday', { day: '2026-12-07', position: 5 }),
    task('Done Wednesday', { day: '2026-12-09', position: 0 }, 'done'),
    task('Wednesday', { day: '2026-12-09', position: 3 }),
  ];

  it("lists today's choices in order, done ones too, then earlier open ones", () => {
    const { planned, fromYesterday } = todayLists(tasks, '2026-12-11');
    expect(titles(planned)).toEqual(['First', 'Second', 'Done today']);
    expect(titles(fromYesterday)).toEqual(['Late Monday', 'Wednesday']);
  });

  it('counts the open tasks of both lists', () => {
    expect(todayCount(tasks, '2026-12-11')).toBe(4);
    expect(todayCount([], '2026-12-11')).toBe(0);
  });

  it('leaves out tasks never chosen and earlier ones that got done', () => {
    expect(inToday(tasks[0]!, '2026-12-11')).toBe(false);
    expect(inToday(tasks[5]!, '2026-12-11')).toBe(false);
    expect(inToday(tasks[5]!, '2026-12-09')).toBe(true);
  });

  it('breaks a tie in place by key', () => {
    const [a, b] = [
      task('A', { day: '2026-12-11', position: 0 }),
      task('B', { day: '2026-12-11', position: 0 }),
    ];
    expect(titles(todayLists([b, a], '2026-12-11').planned)).toEqual([
      'A',
      'B',
    ]);
  });
});
