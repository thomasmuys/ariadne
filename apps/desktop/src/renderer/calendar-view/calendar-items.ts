import type { Task } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { nudgedDate } from '../tasks/task-calendar.ts';
import { acceptTaskDrops, type TaskDrag } from '../tasks/task-drag.ts';
import { isOverdue } from '../tasks/task-fields.ts';
import type { TaskDues } from './task-dues.ts';

/** What the Calendar view's tasks and drop targets share. */
export interface ItemScope {
  readonly drag: TaskDrag;
  readonly dues: TaskDues;
  /** Today, `YYYY-MM-DD`. */
  readonly today: string;
  /** Shows `day` from the next draw on, when a key moves a task there. */
  follow(day: string): void;
  /** Every task, to find the one dropped. */
  tasks(): readonly Task[];
  openTask(id: string): void;
}

/** The id of the line that says how to move a task, for its description. */
export const MOVE_HINT_ID = 'calendar-view-move-hint';

/**
 * A task due on a day: opens on click, moves to another day by dragging or
 * with Alt and an arrow key (a day, or a week with Up and Down).
 */
export function taskItem(scope: ItemScope, task: Task): HTMLLIElement {
  const due = scope.dues.dueOf(task);
  const title = task.title || 'Untitled';
  const open = button('', () => scope.openTask(task.id), {
    className: 'calendar-view-task-open',
    title: `${task.key} ${title}`,
  });
  open.dataset.focusKey = `task:${task.id}`;
  open.append(
    el('span', { className: 'task-key', textContent: task.key }),
    el('span', { className: 'calendar-view-task-title', textContent: title }),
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
  open.setAttribute('aria-describedby', MOVE_HINT_ID);
  open.setAttribute(
    'aria-keyshortcuts',
    'Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown',
  );
  scope.drag.draggable(open, task);
  open.addEventListener('keydown', (event) => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
      return;
    }
    const to = due === null ? undefined : nudgedDate(due, event.key);
    if (!to) return;
    event.preventDefault();
    scope.follow(to);
    scope.dues.move(task, to);
  });
  const item = el('li', { className: 'calendar-view-task' }, open);
  item.dataset.status = task.status;
  if (overdue) item.dataset.overdue = '';
  return item;
}

/** Makes `target` take a dragged task and move it to `day`. */
export function dropTarget(
  scope: Pick<ItemScope, 'drag' | 'dues' | 'tasks'>,
  target: HTMLElement,
  day: string,
): void {
  acceptTaskDrops(scope.drag, target, (id) => moveDropped(scope, id, day));
}

/**
 * Makes a row of `days` side by side take a dragged task, moving it to the
 * day under the pointer: bars over several days sit across the columns.
 */
export function dropOnColumns(
  scope: Pick<ItemScope, 'drag' | 'dues' | 'tasks'>,
  row: HTMLElement,
  days: readonly string[],
): void {
  acceptTaskDrops(scope.drag, row, (id, event) =>
    moveDropped(scope, id, dayAt(row, days, event)),
  );
}

/** The day of `days` under a drop on `row`. */
function dayAt(
  row: HTMLElement,
  days: readonly string[],
  event: DragEvent,
): string | undefined {
  const cell = (event.target as HTMLElement | null)?.closest<HTMLElement>(
    '[data-day]',
  );
  if (cell?.dataset.day) return cell.dataset.day;
  const { left, width } = row.getBoundingClientRect();
  if (width <= 0) return undefined;
  const index = Math.floor(((event.clientX - left) / width) * days.length);
  return days[Math.min(days.length - 1, Math.max(0, index))];
}

/** Moves the dropped task `id` to `day`. */
function moveDropped(
  scope: Pick<ItemScope, 'dues' | 'tasks'>,
  id: string,
  day: string | undefined,
): void {
  const task = scope.tasks().find((candidate) => candidate.id === id);
  if (task && day) scope.dues.move(task, day);
}
