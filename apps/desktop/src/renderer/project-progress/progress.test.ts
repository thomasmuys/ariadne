import type { Task } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { projectProgress } from './progress.ts';

const P = '00000000-0000-4000-a000-000000000001';
const OTHER = '00000000-0000-4000-a000-000000000002';
let n = 0;

function task(fields: Partial<Task> & { title: string }): Task {
  n += 1;
  return {
    id: `00000000-0000-4000-b000-${String(n).padStart(12, '0')}`,
    key: `T-${n}`,
    status: 'todo',
    position: n,
    priority: 'none',
    dueDate: null,
    labels: [],
    kind: 'task',
    parentId: null,
    doneAt: null,
    projectId: P,
    sprintId: null,
    fieldValues: {},
    blockedBy: [],
    repeat: null,
    remindAt: null,
    fromRun: null,
    today: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...fields,
  };
}

// Thursday 10 December 2026: the week runs from Monday 7 to Sunday 13.
const TODAY = '2026-12-10';

describe('projectProgress', () => {
  it('counts the project’s tasks done against all, epics aside', () => {
    const tasks = [
      task({ title: 'A', status: 'done' }),
      task({ title: 'B', status: 'doing' }),
      task({ title: 'C' }),
      task({ title: 'Epic', kind: 'epic', status: 'done' }),
      task({ title: 'Elsewhere', projectId: OTHER, status: 'done' }),
    ];
    expect(projectProgress(tasks, P, TODAY)).toMatchObject({
      done: 1,
      total: 3,
    });
  });

  it('gives each epic its share of tasks done at any depth, open epics first', () => {
    const shipped = task({ title: 'Shipped', kind: 'epic', status: 'done' });
    const levels = task({ title: 'Levels', kind: 'epic' });
    const empty = task({ title: 'Empty', kind: 'epic' });
    const build = task({ title: 'Build', parentId: levels.id });
    const tasks = [
      shipped,
      levels,
      empty,
      task({ title: 'Old', parentId: shipped.id, status: 'done' }),
      build,
      task({ title: 'Sub', parentId: build.id, status: 'done' }),
      task({ title: 'Art', parentId: levels.id, status: 'done' }),
    ];
    const { epics } = projectProgress(tasks, P, TODAY);
    expect(
      epics.map(({ epic, done, total }) => [epic.title, done, total]),
    ).toEqual([
      ['Levels', 2, 3],
      ['Empty', 0, 0],
      ['Shipped', 1, 1],
    ]);
  });

  it('lists open tasks due by Sunday, overdue ones first, soonest first', () => {
    const tasks = [
      task({ title: 'Sunday', dueDate: '2026-12-13' }),
      task({ title: 'Next week', dueDate: '2026-12-14' }),
      task({ title: 'Late', dueDate: '2026-12-01' }),
      task({ title: 'Today', dueDate: TODAY, status: 'doing' }),
      task({ title: 'Done', dueDate: TODAY, status: 'done' }),
      task({ title: 'No date' }),
    ];
    expect(projectProgress(tasks, P, TODAY).due.map((t) => t.title)).toEqual([
      'Late',
      'Today',
      'Sunday',
    ]);
  });
});
