import type { Task } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import {
  dueText,
  filterTasks,
  isFiltered,
  isOverdue,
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
    createdAt: `2026-12-0${n % 9}T00:00:00.000Z`,
    updatedAt: '2026-12-09T00:00:00.000Z',
    ...fields,
  };
}

const TODAY = '2026-12-09';
const titles = (list: Task[]) => list.map((t) => t.title);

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
    ).toEqual({ priority: 'high', due: 'any', label: 'any', sort: 'due' });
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
