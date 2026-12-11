// @vitest-environment happy-dom
import type { Task } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createTaskDrag } from '../tasks/task-drag.ts';
import { task } from '../tasks/tasks-test-setup.ts';
import { taskChip, type TaskChipScope } from './task-due-chip.ts';
import type { TaskDues } from './task-dues.ts';

const TODAY = '2026-12-10';

function setup(fields: Partial<Task> = {}, extra: Partial<TaskChipScope> = {}) {
  document.body.innerHTML = '<ul></ul>';
  const list = document.querySelector('ul')!;
  const shown: Task = {
    ...task('Write report', 'todo', 0),
    dueDate: TODAY,
    ...fields,
  };
  const dues: TaskDues = {
    dueOf: (t) => t.dueDate,
    move: vi.fn(),
  };
  const scope: TaskChipScope = {
    prefix: 'calendar',
    hintId: 'hint',
    today: TODAY,
    drag: createTaskDrag(document.body, () => {}),
    dues,
    focusKey: (t) => `${t.id}:open`,
    openTask: vi.fn(),
    follow: vi.fn(),
    ...extra,
  };
  const item = taskChip(scope, shown);
  list.append(item);
  const open = item.querySelector<HTMLButtonElement>('.calendar-task-open')!;
  const press = (key: string, mods: KeyboardEventInit = { altKey: true }) => {
    const event = new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
      ...mods,
    });
    open.dispatchEvent(event);
    return event;
  };
  return { shown, scope, dues, item, open, press };
}

describe('task chip', () => {
  it('shows the key and title, opens the task, and says how to move it', () => {
    const t = setup();
    expect(t.item.className).toBe('calendar-task');
    expect(t.item.dataset.id).toBe(t.shown.id);
    expect(t.item.dataset.status).toBe('todo');
    expect(t.open.querySelector('.task-key')!.textContent).toBe(t.shown.key);
    expect(t.open.querySelector('.calendar-task-title')!.textContent).toBe(
      'Write report',
    );
    expect(t.open.title).toBe(`${t.shown.key} Write report`);
    expect(t.open.dataset.focusKey).toBe(`${t.shown.id}:open`);
    expect(t.open.getAttribute('aria-describedby')).toBe('hint');
    expect(t.open.getAttribute('aria-keyshortcuts')).toContain('Alt+ArrowUp');
    expect(t.open.draggable).toBe(true);
    t.open.click();
    expect(t.scope.openTask).toHaveBeenCalledWith(t.shown);
  });

  it('shows a title still being typed, and Untitled for none', () => {
    expect(
      setup({}, { titleOf: () => 'Write the report' }).open.textContent,
    ).toContain('Write the report');
    expect(setup({ title: '' }).open.textContent).toContain('Untitled');
  });

  it('marks an overdue task until it is done, and says both', () => {
    const late = setup({ dueDate: '2026-12-01' });
    expect(late.item.dataset.overdue).toBe('');
    expect(late.open.textContent).toContain(', overdue');
    const done = setup({ dueDate: '2026-12-01', status: 'done' });
    expect(done.item.dataset.overdue).toBeUndefined();
    expect(done.open.textContent).toContain(', done');
  });

  it('moves a day with Alt and Left or Right, and a week with Up or Down', () => {
    const t = setup();
    expect(t.press('ArrowRight').defaultPrevented).toBe(true);
    expect(t.scope.follow).toHaveBeenLastCalledWith('2026-12-11');
    expect(t.dues.move).toHaveBeenLastCalledWith(t.shown, '2026-12-11');
    t.press('ArrowLeft');
    expect(t.dues.move).toHaveBeenLastCalledWith(t.shown, '2026-12-09');
    t.press('ArrowDown');
    expect(t.dues.move).toHaveBeenLastCalledWith(t.shown, '2026-12-17');
    t.press('ArrowUp');
    expect(t.dues.move).toHaveBeenLastCalledWith(t.shown, '2026-12-03');
  });

  it('leaves other keys and other modifiers alone', () => {
    const t = setup();
    expect(t.press('ArrowRight', {}).defaultPrevented).toBe(false);
    expect(
      t.press('ArrowRight', { altKey: true, shiftKey: true }).defaultPrevented,
    ).toBe(false);
    expect(t.press('Enter').defaultPrevented).toBe(false);
    expect(t.dues.move).not.toHaveBeenCalled();
  });

  it('moves a task with no date only by dragging', () => {
    const t = setup({ dueDate: null });
    expect(t.open.hasAttribute('aria-keyshortcuts')).toBe(false);
    expect(t.open.hasAttribute('aria-describedby')).toBe(false);
    expect(t.press('ArrowRight').defaultPrevented).toBe(false);
    expect(t.open.draggable).toBe(true);
  });

  it('names its parts after the calendar it is in', () => {
    const t = setup({}, { prefix: 'calendar-view' });
    expect(t.item.className).toBe('calendar-view-task');
    expect(t.item.querySelector('.calendar-view-task-open')).not.toBeNull();
    expect(t.item.querySelector('.calendar-view-task-title')).not.toBeNull();
  });
});
