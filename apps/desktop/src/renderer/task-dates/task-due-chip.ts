import type { Task } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { nudgedDate } from '../tasks/task-calendar.ts';
import type { TaskDrag } from '../tasks/task-drag.ts';
import { isOverdue } from '../tasks/task-fields.ts';
import type { TaskDues } from './task-dues.ts';

/** What a calendar's task chips share. */
export interface TaskChipScope {
  /**
   * Starts the chip's class names: `<prefix>-task` on the item,
   * `<prefix>-task-open` on its button and `<prefix>-task-title` on the title.
   */
  readonly prefix: string;
  /** The id of the line that says how to move a task, for its description. */
  readonly hintId: string;
  /** Today, `YYYY-MM-DD`. */
  readonly today: string;
  readonly drag: TaskDrag;
  readonly dues: TaskDues;
  /** The `data-focus-key` of a task's button, to keep focus over redraws. */
  focusKey(task: Task): string;
  /** The title to show, when it may differ from the stored one. */
  titleOf?(task: Task): string;
  openTask(task: Task): void;
  /** Called before a key moves a task to `day`, to keep it in sight. */
  follow?(day: string): void;
}

/**
 * A task on a calendar: opens on click, moves to another day by dragging or
 * with Alt and an arrow key (a day, or a week with Up and Down). A task
 * with no date moves only by dragging.
 */
export function taskChip(scope: TaskChipScope, task: Task): HTMLLIElement {
  const { prefix } = scope;
  const due = scope.dues.dueOf(task);
  const title = (scope.titleOf?.(task) ?? task.title) || 'Untitled';
  // A short day cuts the title; the tooltip has all of it.
  const open = button('', () => scope.openTask(task), {
    className: `${prefix}-task-open`,
    title: `${task.key} ${title}`,
  });
  open.dataset.focusKey = scope.focusKey(task);
  open.append(
    el('span', { className: 'task-key', textContent: task.key }),
    el('span', { className: `${prefix}-task-title`, textContent: title }),
  );
  const overdue = isOverdue({ ...task, dueDate: due }, scope.today);
  if (overdue) {
    open.append(
      el('span', { className: 'visually-hidden', textContent: ', overdue' }),
    );
  }
  if (task.status === 'done') {
    open.append(
      el('span', { className: 'visually-hidden', textContent: ', done' }),
    );
  }
  // The button drags, not the item: a draggable parent breaks selecting
  // text in a date field beside it.
  scope.drag.draggable(open, task);
  if (due !== null) {
    open.setAttribute('aria-describedby', scope.hintId);
    open.setAttribute(
      'aria-keyshortcuts',
      'Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown',
    );
    open.addEventListener('keydown', (event) => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return;
      }
      const to = nudgedDate(due, event.key);
      if (!to) return;
      event.preventDefault();
      scope.follow?.(to);
      scope.dues.move(task, to);
    });
  }
  const item = el('li', { className: `${prefix}-task` }, open);
  item.dataset.id = task.id;
  item.dataset.status = task.status;
  if (overdue) item.dataset.overdue = '';
  return item;
}
