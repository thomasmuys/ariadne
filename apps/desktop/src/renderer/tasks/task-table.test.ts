import type { CustomField, Task, TaskLabel } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_TABLE,
  moveShownColumn,
  nextSort,
  parseTableSettings,
  setHidden,
  shownColumns,
  sortTable,
  TABLE_COLUMNS,
  type TableSettings,
} from './task-table.ts';

let next = 1;
function task(title: string, fields: Partial<Task> = {}): Task {
  const n = next++;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    key: `T-${n}`,
    title,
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
    createdAt: `2026-12-${String(n).padStart(2, '0')}T00:00:00.000Z`,
    updatedAt: '2026-12-09T00:00:00.000Z',
    ...fields,
  };
}

const titles = (tasks: Task[]) => tasks.map((t) => t.title);
const data = (all: Task[], fields: CustomField[] = []) => ({
  all,
  labels: [],
  fields,
});

const ENGINE: CustomField = {
  id: '00000000-0000-4000-b000-000000000001',
  projectId: '00000000-0000-4000-c000-000000000001',
  name: 'Engine',
  type: 'choice',
  choices: [
    { id: '00000000-0000-4000-d000-000000000001', name: 'Unity' },
    { id: '00000000-0000-4000-d000-000000000002', name: 'Godot' },
  ],
};
const engineColumn = `field:${ENGINE.id}` as const;

describe('custom field columns', () => {
  it('shows the fields in view after the built-in columns, and moves them', () => {
    const settings = parseTableSettings(null);
    const shown = shownColumns(settings, [ENGINE.id]);
    expect(shown.at(-1)).toBe(engineColumn);
    expect(shownColumns(settings)).not.toContain(engineColumn);

    const moved = moveShownColumn(settings, engineColumn, -1, [ENGINE.id]);
    expect(shownColumns(moved, [ENGINE.id]).slice(-2)).toEqual([
      engineColumn,
      'progress',
    ]);
    // Stored, so the place survives a reload and other projects.
    expect(parseTableSettings(JSON.stringify(moved))).toEqual(moved);
    expect(shownColumns(moved)).not.toContain(engineColumn);
  });

  it('hides a field column and sorts by its choices in their order', () => {
    const hidden = setHidden(parseTableSettings(null), engineColumn, true);
    expect(shownColumns(hidden, [ENGINE.id])).not.toContain(engineColumn);
    const [unity, godot] = ENGINE.choices.map((c) => c.id);
    const rows = [
      task('None'),
      task('Godot', { fieldValues: { [ENGINE.id]: godot ?? '' } }),
      task('Unity', { fieldValues: { [ENGINE.id]: unity ?? '' } }),
    ];
    const sort = (direction: 'asc' | 'desc') =>
      titles(
        sortTable(
          rows,
          { column: engineColumn, direction },
          data(rows, [ENGINE]),
        ),
      );
    expect(sort('asc')).toEqual(['Unity', 'Godot', 'None']);
    expect(sort('desc')).toEqual(['Godot', 'Unity', 'None']);
  });
});

describe('parseTableSettings', () => {
  it('starts with every column but Created', () => {
    expect(parseTableSettings(null)).toEqual(DEFAULT_TABLE);
    expect(parseTableSettings('nonsense')).toEqual(DEFAULT_TABLE);
    expect(parseTableSettings('null')).toEqual(DEFAULT_TABLE);
    expect(shownColumns(DEFAULT_TABLE)).not.toContain('created');
  });

  it('keeps a stored order, drops unknown columns and adds new ones in place', () => {
    const settings = parseTableSettings(
      JSON.stringify({
        order: ['title', 'key', 'bogus', 'title', 'due'],
        hidden: ['priority', 'key', 'bogus'],
        sort: { column: 'due', direction: 'desc' },
      }),
    );
    // Missing columns go after the one before them by default.
    expect(settings.order.slice(0, 5)).toEqual([
      'title',
      'status',
      'priority',
      'key',
      'due',
    ]);
    expect(settings.order).toHaveLength(TABLE_COLUMNS.length);
    expect(new Set(settings.order).size).toBe(TABLE_COLUMNS.length);
    // The key always shows; a column added since stays hidden if hidden by default.
    expect(settings.hidden).toEqual(['priority', 'created']);
    expect(settings.sort).toEqual({ column: 'due', direction: 'desc' });
  });

  it('drops a stored sort by a hidden column', () => {
    const stored = JSON.stringify({
      hidden: ['created'],
      sort: { column: 'created', direction: 'asc' },
    });
    expect(parseTableSettings(stored).sort).toBeUndefined();
  });

  it('ignores a broken sort', () => {
    for (const sort of [
      { column: 'nope', direction: 'asc' },
      { column: 'due', direction: 'up' },
      'due',
    ]) {
      expect(parseTableSettings(JSON.stringify({ sort })).sort).toBeUndefined();
    }
  });
});

describe('moveShownColumn', () => {
  it('swaps with the next shown column, past hidden ones', () => {
    const settings = setHidden(DEFAULT_TABLE, 'status', true);
    const moved = moveShownColumn(settings, 'priority', -1);
    expect(shownColumns(moved).slice(0, 3)).toEqual([
      'key',
      'priority',
      'title',
    ]);
    // Nothing to pass: unchanged, the same object.
    expect(moveShownColumn(settings, 'key', -1)).toBe(settings);
    expect(moveShownColumn(settings, 'status', 1)).toBe(settings);
  });
});

describe('setHidden', () => {
  it('never hides the key, and drops a sort by a hidden column', () => {
    expect(setHidden(DEFAULT_TABLE, 'key', true)).toBe(DEFAULT_TABLE);
    const sorted: TableSettings = {
      ...DEFAULT_TABLE,
      sort: { column: 'due', direction: 'asc' },
    };
    const hidden = setHidden(sorted, 'due', true);
    expect(hidden.hidden).toContain('due');
    expect(hidden.sort).toBeUndefined();
    expect(setHidden(hidden, 'due', false).hidden).not.toContain('due');
  });
});

describe('nextSort', () => {
  it('goes ascending, descending, then off', () => {
    const asc = nextSort(undefined, 'title');
    expect(asc).toEqual({ column: 'title', direction: 'asc' });
    const desc = nextSort(asc, 'title');
    expect(desc).toEqual({ column: 'title', direction: 'desc' });
    expect(nextSort(desc, 'title')).toBeUndefined();
    expect(nextSort(desc, 'due')).toEqual({ column: 'due', direction: 'asc' });
  });
});

describe('sortTable', () => {
  it('without a sort, follows the board: status, then position', () => {
    const a = task('A', { status: 'done', position: 0 });
    const b = task('B', { status: 'todo', position: 1 });
    const c = task('C', { status: 'todo', position: 0 });
    const d = task('D', { status: 'doing', position: 0 });
    expect(
      titles(
        sortTable([a, b, c, d], undefined, { all: [], labels: [], fields: [] }),
      ),
    ).toEqual(['C', 'B', 'D', 'A']);
  });

  it('sorts by due date with undated tasks last both ways', () => {
    const none = task('None');
    const late = task('Late', { dueDate: '2026-12-20' });
    const soon = task('Soon', { dueDate: '2026-12-10' });
    const rows = [none, late, soon];
    const up = sortTable(rows, { column: 'due', direction: 'asc' }, data(rows));
    expect(titles(up)).toEqual(['Soon', 'Late', 'None']);
    const down = sortTable(
      rows,
      { column: 'due', direction: 'desc' },
      data(rows),
    );
    expect(titles(down)).toEqual(['Late', 'Soon', 'None']);
  });

  it('sorts keys by number, titles naturally and priorities by rank', () => {
    const rows = [
      task('Task 10', { key: 'T-10', priority: 'low' }),
      task('task 9', { key: 'T-9', priority: 'urgent' }),
      task('Task 2', { key: 'T-2', priority: 'none' }),
    ];
    const by = (
      column: 'key' | 'title' | 'priority',
      direction: 'asc' | 'desc',
    ) => titles(sortTable(rows, { column, direction }, data(rows)));
    expect(by('key', 'asc')).toEqual(['Task 2', 'task 9', 'Task 10']);
    expect(by('title', 'asc')).toEqual(['Task 2', 'task 9', 'Task 10']);
    expect(by('priority', 'desc')).toEqual(['task 9', 'Task 10', 'Task 2']);
    // No priority and no title count as empty: last both ways.
    expect(by('priority', 'asc')).toEqual(['Task 10', 'task 9', 'Task 2']);
    const untitled = task('');
    const named = [untitled, ...rows];
    expect(
      sortTable(named, { column: 'title', direction: 'asc' }, data(named)).at(
        -1,
      ),
    ).toBe(untitled);
  });

  it('sorts by label names, parent, progress, type and status', () => {
    const labels: TaskLabel[] = [
      { id: 'l1', name: 'zeta', color: 'blue' },
      { id: 'l2', name: 'alpha', color: 'red' },
    ];
    const epic = task('Epic', { kind: 'epic' });
    const parent = task('Parent');
    const child = task('Child', {
      parentId: parent.id,
      labels: ['l1'],
      status: 'done',
    });
    const other = task('Other', { parentId: epic.id, labels: ['l1', 'l2'] });
    const all = [epic, parent, child, other];
    const by = (column: Parameters<typeof sortTable>[1] & object) =>
      titles(sortTable(all, column, { all, labels, fields: [] }));
    expect(by({ column: 'labels', direction: 'asc' })).toEqual([
      'Other',
      'Child',
      'Epic',
      'Parent',
    ]);
    expect(by({ column: 'parent', direction: 'asc' })).toEqual([
      'Other',
      'Child',
      'Epic',
      'Parent',
    ]);
    // Parent has 1 of 1 done, Epic 0 of 1; the rest have no tasks inside.
    expect(by({ column: 'progress', direction: 'desc' })).toEqual([
      'Parent',
      'Epic',
      'Other',
      'Child',
    ]);
    expect(by({ column: 'type', direction: 'asc' })[0]).toBe('Epic');
    expect(by({ column: 'status', direction: 'desc' })[0]).toBe('Child');
  });
});
