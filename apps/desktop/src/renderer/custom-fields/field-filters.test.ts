import type { CustomField, Task } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import {
  filterTasks,
  NO_FILTERS,
  parseFilters,
  sortTasks,
} from '../tasks/task-fields.ts';
import { fieldFilterOptions, fieldsInScope } from './field-filters.ts';

const GAME = '00000000-0000-4000-c000-000000000001';
const UNITY = '00000000-0000-4000-d000-000000000001';
const GODOT = '00000000-0000-4000-d000-000000000002';
const ENGINE: CustomField = {
  id: '00000000-0000-4000-b000-000000000001',
  projectId: GAME,
  name: 'Engine',
  type: 'choice',
  choices: [
    { id: UNITY, name: 'Unity' },
    { id: GODOT, name: 'Godot' },
  ],
};
const POINTS: CustomField = {
  id: '00000000-0000-4000-b000-000000000002',
  projectId: GAME,
  name: 'Points',
  type: 'number',
  choices: [],
};

let n = 0;
function task(title: string, fieldValues: Task['fieldValues'] = {}): Task {
  n += 1;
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
    projectId: GAME,
    sprintId: null,
    fieldValues,
    blockedBy: [],
    repeat: null,
    remindAt: null,
    fromRun: null,
    today: null,
    createdAt: '2026-12-09T00:00:00.000Z',
    updatedAt: '2026-12-09T00:00:00.000Z',
  };
}

const tasks = [
  task('Godot, 8', { [ENGINE.id]: GODOT, [POINTS.id]: 8 }),
  task('Nothing'),
  task('Unity, 13', { [ENGINE.id]: UNITY, [POINTS.id]: 13 }),
  task('Godot, 2', { [ENGINE.id]: GODOT, [POINTS.id]: 2 }),
];
const titles = (list: Task[]) => list.map((t) => t.title);
const shown = (field: string) =>
  titles(filterTasks(tasks, { ...NO_FILTERS, field }, '2026-12-09'));

describe('custom field filters', () => {
  it('offers each choice and empty for a choice field, filled in for others', () => {
    expect(
      fieldFilterOptions([ENGINE, POINTS]).map(([, text]) => text),
    ).toEqual([
      'Any field',
      'Engine: Unity',
      'Engine: Godot',
      'Engine: empty',
      'Points: filled in',
      'Points: empty',
    ]);
  });

  it('keeps the tasks with a choice, with any value, or with none', () => {
    expect(shown(`${ENGINE.id}:${GODOT}`)).toEqual(['Godot, 8', 'Godot, 2']);
    expect(shown(`${POINTS.id}:set`)).toEqual([
      'Godot, 8',
      'Unity, 13',
      'Godot, 2',
    ]);
    expect(shown(`${ENGINE.id}:empty`)).toEqual(['Nothing']);
    expect(shown('any')).toHaveLength(4);
  });

  it('sorts by a choice in its order and by numbers by size, empty last', () => {
    expect(titles(sortTasks(tasks, `field:${ENGINE.id}`, [ENGINE]))).toEqual([
      'Unity, 13',
      'Godot, 8',
      'Godot, 2',
      'Nothing',
    ]);
    expect(titles(sortTasks(tasks, `field:${POINTS.id}`, [POINTS]))).toEqual([
      'Godot, 2',
      'Godot, 8',
      'Unity, 13',
      'Nothing',
    ]);
    // A field that is gone keeps the dragged order.
    expect(titles(sortTasks(tasks, `field:${POINTS.id}`))).toEqual(
      titles(tasks),
    );
  });

  it('remembers a field filter and sort, and drops ones that cannot be', () => {
    const kept = parseFilters(
      JSON.stringify({
        field: `${ENGINE.id}:${GODOT}`,
        sort: `field:${ENGINE.id}`,
      }),
    );
    expect(kept).toMatchObject({
      field: `${ENGINE.id}:${GODOT}`,
      sort: `field:${ENGINE.id}`,
    });
    expect(
      parseFilters(JSON.stringify({ field: 'x'.repeat(500), sort: 'field:' })),
    ).toMatchObject({ field: 'any', sort: 'manual' });
  });

  it('scopes fields to the project shown', () => {
    const other = { ...POINTS, projectId: 'elsewhere' };
    expect(fieldsInScope([ENGINE, other], GAME)).toEqual([ENGINE]);
    expect(fieldsInScope([ENGINE, other], undefined)).toEqual([ENGINE, other]);
  });
});
