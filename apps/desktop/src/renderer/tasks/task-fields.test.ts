import type { Task } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import {
  dueText,
  filterTasks,
  isFiltered,
  isOverdue,
  laneOf,
  NO_FILTERS,
  parseFilters,
  sortTasks,
} from './task-fields.ts';

let n = 0;
function task(fields: Partial<Task> = {}): Task {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    key: `T-${n}`,
    title: `Task ${n}`,
    status: 'todo',
    position: n,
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
    today: null,
    createdAt: `2026-12-0${n % 9}T00:00:00.000Z`,
    updatedAt: '2026-12-09T00:00:00.000Z',
    ...fields,
  };
}

const TODAY = '2026-12-09';
const titles = (list: Task[]) => list.map((t) => t.title);

describe('filtering by sprint', () => {
  const now = '00000000-0000-4000-a000-000000000001';
  const next = '00000000-0000-4000-a000-000000000002';
  const tasks = [
    task({ title: 'in this sprint', sprintId: now }),
    task({ title: 'in the next', sprintId: next }),
    task({ title: 'in the backlog' }),
  ];
  const shown = (sprint: string, current?: string) =>
    titles(filterTasks(tasks, { ...NO_FILTERS, sprint }, TODAY, current));

  it('shows only the current sprint', () => {
    expect(shown('current', now)).toEqual(['in this sprint']);
    expect(isFiltered({ ...NO_FILTERS, sprint: 'current' })).toBe(true);
  });

  it('shows nothing for the current sprint when none runs', () => {
    expect(shown('current')).toEqual([]);
  });

  it('shows the backlog, or one sprint', () => {
    expect(shown('none', now)).toEqual(['in the backlog']);
    expect(shown(next, now)).toEqual(['in the next']);
    expect(shown('any', now)).toHaveLength(3);
  });
});

describe('filterTasks', () => {
  const tasks = [
    task({ title: 'urgent today', priority: 'urgent', dueDate: TODAY }),
    task({ title: 'high sunday', priority: 'high', dueDate: '2026-12-13' }),
    task({ title: 'high next week', priority: 'high', dueDate: '2026-12-14' }),
    task({ title: 'low', priority: 'low', labels: ['bug'] }),
    task({ title: 'plain' }),
  ];

  it('shows high-priority tasks due this week', () => {
    expect(
      titles(
        filterTasks(
          tasks,
          { ...NO_FILTERS, priority: 'high', due: 'week' },
          TODAY,
        ),
      ),
    ).toEqual(['urgent today', 'high sunday']);
  });

  it('filters by label or by having none', () => {
    expect(
      titles(filterTasks(tasks, { ...NO_FILTERS, label: 'bug' }, TODAY)),
    ).toEqual(['low']);
    expect(
      filterTasks(tasks, { ...NO_FILTERS, label: 'none' }, TODAY),
    ).toHaveLength(4);
  });

  it('shows everything without filters', () => {
    expect(filterTasks(tasks, NO_FILTERS, TODAY)).toHaveLength(5);
    expect(isFiltered(NO_FILTERS)).toBe(false);
    // An order alone hides nothing.
    expect(isFiltered({ ...NO_FILTERS, sort: 'due' })).toBe(false);
  });
});

describe('sortTasks', () => {
  it('orders by priority, due date, age or title, ties by position', () => {
    const a = task({
      title: 'b',
      priority: 'low',
      dueDate: '2026-12-20',
      createdAt: '2026-12-01T00:00:00.000Z',
    });
    const b = task({
      title: 'A',
      priority: 'urgent',
      createdAt: '2026-12-03T00:00:00.000Z',
    });
    const c = task({
      title: 'c',
      priority: 'low',
      dueDate: '2026-12-10',
      createdAt: '2026-12-02T00:00:00.000Z',
    });
    expect(titles(sortTasks([a, b, c], 'priority'))).toEqual(['A', 'b', 'c']);
    expect(titles(sortTasks([a, b, c], 'due'))).toEqual(['c', 'b', 'A']);
    expect(titles(sortTasks([a, b, c], 'newest'))).toEqual(['A', 'c', 'b']);
    expect(titles(sortTasks([c, b, a], 'title'))).toEqual(['A', 'b', 'c']);
    expect(titles(sortTasks([c, b, a], 'manual'))).toEqual(['b', 'A', 'c']);
  });
});

describe('epics', () => {
  const epic = task({ title: 'epic', kind: 'epic' });
  const inEpic = task({ title: 'in epic', parentId: epic.id });
  const sub = task({ title: 'sub', parentId: inEpic.id });
  const loose = task({ title: 'loose' });
  const looseSub = task({ title: 'loose sub', parentId: loose.id });
  const all = [epic, inEpic, sub, loose, looseSub];

  it('finds the epic a task sits in, at any depth', () => {
    expect(all.map((t) => laneOf(all, t))).toEqual([
      epic.id,
      epic.id,
      epic.id,
      'none',
      'none',
    ]);
  });

  it('filters by epic, or by no epic', () => {
    expect(
      titles(filterTasks(all, { ...NO_FILTERS, epic: epic.id }, TODAY)),
    ).toEqual(['epic', 'in epic', 'sub']);
    expect(
      titles(filterTasks(all, { ...NO_FILTERS, epic: 'none' }, TODAY)),
    ).toEqual(['loose', 'loose sub']);
    expect(isFiltered({ ...NO_FILTERS, epic: 'none' })).toBe(true);
    expect(isFiltered({ ...NO_FILTERS, group: 'epic' })).toBe(false);
  });
});

describe('parseFilters', () => {
  it('keeps what it knows and drops the rest', () => {
    expect(parseFilters(null)).toEqual(NO_FILTERS);
    expect(parseFilters('not json')).toEqual(NO_FILTERS);
    expect(parseFilters('null')).toEqual(NO_FILTERS);
    expect(
      parseFilters(
        JSON.stringify({
          priority: 'high',
          due: 'soon',
          label: 7,
          sort: 'due',
        }),
      ),
    ).toEqual({
      priority: 'high',
      due: 'any',
      label: 'any',
      epic: 'any',
      sprint: 'any',
      field: 'any',
      sort: 'due',
      group: 'none',
      listGroup: 'status',
      emptyGroups: true,
    });
    expect(
      parseFilters(
        JSON.stringify({ epic: 'e1', group: 'epic', sprint: 'current' }),
      ),
    ).toMatchObject({ epic: 'e1', group: 'epic', sprint: 'current' });
  });
});

describe('due dates', () => {
  it('says near days in words and others as dates', () => {
    expect(dueText(TODAY, TODAY)).toBe('Today');
    expect(dueText('2026-12-10', TODAY)).toBe('Tomorrow');
    expect(dueText('2026-12-08', TODAY)).toBe('Yesterday');
    expect(dueText('2026-12-12', TODAY)).toMatch(/Sat/);
    expect(dueText('2026-12-25', TODAY)).toMatch(/25/);
    expect(dueText('2027-01-25', TODAY)).toMatch(/2027/);
  });

  it('calls a past date overdue only on open tasks', () => {
    expect(isOverdue(task({ dueDate: '2026-12-08' }), TODAY)).toBe(true);
    expect(
      isOverdue(task({ dueDate: '2026-12-08', status: 'done' }), TODAY),
    ).toBe(false);
    expect(isOverdue(task({ dueDate: TODAY }), TODAY)).toBe(false);
  });
});
