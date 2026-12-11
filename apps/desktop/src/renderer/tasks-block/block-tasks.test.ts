// @vitest-environment happy-dom
import { ALL_TASKS_BLOCK, type Task } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { task } from '../tasks/tasks-test-setup.ts';
import {
  blockTasks,
  boardColumns,
  listRows,
  statusesOf,
} from './block-tasks.ts';

const PROJECT = '0b9c8d7e-6f5a-4b3c-8d2e-1f0a9b8c7d6e';
const LABEL = '7a6b5c4d-3e2f-4a1b-8c9d-0e1f2a3b4c5d';

const titles = (tasks: readonly Task[]) => tasks.map((t) => t.title);

/** An inventory epic with three tasks, and a task elsewhere. */
function workspace() {
  const epic = { ...task('Inventory', 'doing', 0), kind: 'epic' as const };
  const slots = { ...task('Slots', 'todo', 0), parentId: epic.id };
  const drag = { ...task('Drag items', 'doing', 1), parentId: epic.id };
  const icons = { ...task('Icons', 'done', 0), parentId: epic.id };
  const other = { ...task('Menus', 'todo', 1), projectId: PROJECT };
  for (const t of [epic, slots, drag, icons]) t.projectId = PROJECT;
  other.labels = [LABEL];
  return {
    epic,
    slots,
    drag,
    icons,
    other,
    all: [epic, slots, drag, icons, other],
  };
}

describe('the tasks a block shows', () => {
  it('reads status as open, any or one status', () => {
    expect(statusesOf({ ...ALL_TASKS_BLOCK, status: 'open' })).toEqual([
      'todo',
      'doing',
    ]);
    expect(statusesOf(ALL_TASKS_BLOCK)).toEqual(['todo', 'doing', 'done']);
    expect(statusesOf({ ...ALL_TASKS_BLOCK, status: 'done' })).toEqual([
      'done',
    ]);
  });

  it('shows the open tasks of an epic, with the epic itself', () => {
    const { epic, all } = workspace();
    const shown = blockTasks(
      all,
      { ...ALL_TASKS_BLOCK, status: 'open', epic: epic.id },
      new Set(),
    );
    expect(titles(shown).sort()).toEqual(['Drag items', 'Inventory', 'Slots']);
  });

  it('filters by project and label', () => {
    const { all } = workspace();
    const outside = { ...task('Loose', 'todo', 2) };
    expect(
      titles(
        blockTasks(
          [...all, outside],
          { ...ALL_TASKS_BLOCK, project: PROJECT },
          new Set(),
        ),
      ),
    ).not.toContain('Loose');
    expect(
      titles(blockTasks(all, { ...ALL_TASKS_BLOCK, label: LABEL }, new Set())),
    ).toEqual(['Menus']);
    expect(
      titles(blockTasks(all, { ...ALL_TASKS_BLOCK, label: 'none' }, new Set())),
    ).not.toContain('Menus');
  });

  it('keeps a task ticked here even once its status no longer matches', () => {
    const { slots, all } = workspace();
    const done = all.map((t) =>
      t.id === slots.id ? { ...t, status: 'done' as const } : t,
    );
    const open = { ...ALL_TASKS_BLOCK, status: 'open' as const };
    expect(titles(blockTasks(done, open, new Set()))).not.toContain('Slots');
    expect(titles(blockTasks(done, open, new Set([slots.id])))).toContain(
      'Slots',
    );
  });
});

describe('arranging a block', () => {
  it('lists by status, then in each status’s order', () => {
    const { all } = workspace();
    expect(titles(listRows(all, [], new Set()))).toEqual([
      'Slots',
      'Menus',
      'Inventory',
      'Drag items',
      'Icons',
    ]);
  });

  it('keeps a ticked task in its row, so the next one stays put', () => {
    const a = task('A', 'todo', 0);
    const b = task('B', 'todo', 1);
    const c = task('C', 'todo', 2);
    const ticked = { ...a, status: 'done' as const, position: 0 };
    const rows = listRows([ticked, b, c], [a.id, b.id, c.id], new Set([a.id]));
    expect(titles(rows)).toEqual(['A', 'B', 'C']);
  });

  it('puts a board column for each status shown, and for where a kept task went', () => {
    const a = task('A', 'todo', 0);
    const done = { ...task('B', 'done', 0) };
    const open = { ...ALL_TASKS_BLOCK, status: 'open' as const };
    expect(boardColumns([a], open).map((c) => c.status)).toEqual([
      'todo',
      'doing',
    ]);
    expect(
      boardColumns([a, done], open).map((c) => [c.status, titles(c.tasks)]),
    ).toEqual([
      ['todo', ['A']],
      ['doing', []],
      ['done', ['B']],
    ]);
  });
});
