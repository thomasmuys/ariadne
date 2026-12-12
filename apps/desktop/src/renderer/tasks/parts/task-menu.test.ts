// @vitest-environment happy-dom
import type { Task } from '@ariadne/contracts';
import type { SuggestQuery } from '@ariadne/editor';
import { describe, expect, it, vi } from 'vitest';
import { createTaskMenu, matchTasks, taskChoices } from './task-menu.ts';

let n = 0;
function task(
  title: string,
  status: Task['status'] = 'todo',
  updatedAt = '2026-01-01T00:00:00.000Z',
): Task {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    key: `T-${n}`,
    title,
    status,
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
    createdAt: updatedAt,
    updatedAt,
  };
}

const keys = (list: Task[]) => list.map((t) => t.key);

describe('matchTasks', () => {
  const tasks = [
    task('Ship beta', 'done', '2026-01-05T00:00:00.000Z'),
    task('Fix ship log', 'todo', '2026-01-01T00:00:00.000Z'),
    task('Shipping notes', 'doing', '2026-01-02T00:00:00.000Z'),
    task('Spaceship', 'todo', '2026-01-03T00:00:00.000Z'),
  ];

  it('ranks title starts, then word starts, then any match; open first', () => {
    expect(matchTasks(tasks, 'ship').map((t) => t.title)).toEqual([
      'Shipping notes',
      'Ship beta',
      'Fix ship log',
      'Spaceship',
    ]);
  });

  it('finds a task by its whole key only', () => {
    const many = Array.from({ length: 12 }, (_, i) => task(`Task ${i}`));
    const ten = many[9]!;
    expect(keys(matchTasks(many, ten.key.toLowerCase()))).toEqual([ten.key]);
    expect(matchTasks(many, 'T-0')).toEqual([]);
  });

  it('lists recent open tasks first for an empty query', () => {
    expect(keys(matchTasks(tasks, ' '))).toEqual(
      keys([tasks[3]!, tasks[2]!, tasks[1]!, tasks[0]!]),
    );
  });
});

describe('taskChoices', () => {
  const tasks = [task('Write docs')];

  it('offers a new task for a title that does not exist yet', () => {
    expect(taskChoices(tasks, 'Write  ')).toEqual([
      { kind: 'task', task: tasks[0] },
      { kind: 'create', title: 'Write' },
    ]);
    expect(taskChoices(tasks, 'write docs')).toEqual([
      { kind: 'task', task: tasks[0] },
    ]);
    expect(taskChoices(tasks, '')).toEqual([{ kind: 'task', task: tasks[0] }]);
    // A key is never a title.
    expect(taskChoices(tasks, 'T-99')).toEqual([]);
  });
});

describe('createTaskMenu', () => {
  const tasks = [
    task('Alpha', 'todo', '2026-01-02T00:00:00.000Z'),
    task('Beta', 'done', '2026-01-03T00:00:00.000Z'),
  ];
  const query = (text: string): SuggestQuery => ({
    query: text,
    range: { from: 1, to: 7 + text.length },
    rect: { left: 10, top: 10, bottom: 30 },
  });

  it('lists tasks with keys and status, and chooses one', () => {
    const root = document.createElement('ul');
    document.body.append(root);
    const choose = vi.fn();
    const menu = createTaskMenu({ root, tasks: () => tasks, choose });
    menu.onQuery(query(''));
    const items = [...root.querySelectorAll('li')].map((li) => li.textContent);
    expect(items).toEqual([
      `${tasks[0]!.key} Alpha`,
      `${tasks[1]!.key} Beta · Done`,
    ]);
    expect(root.getAttribute('aria-label')).toBe('Mention a task');
    menu.onKey(new KeyboardEvent('keydown', { key: 'ArrowDown' }));
    menu.onKey(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(choose).toHaveBeenCalledWith(
      { kind: 'task', task: tasks[1] },
      query(''),
    );
    expect(root.hidden).toBe(true);
  });
});
