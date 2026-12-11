import type { Task } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { nudgedDate } from '../task-calendar.ts';
import type { TaskDrag } from '../task-drag.ts';
import { isOverdue } from '../task-fields.ts';
import type { TaskDues } from './task-dues.ts';

/** What the Calendar view's tasks and drop targets share. */
export interface ItemScope {
  readonly drag: TaskDrag;
  readonly dues: TaskDues;
  /** Today, `YYYY-MM-DD`. */
  readonly today: string;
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
    scope.dues.move(task, to);
  });
  const item = el('li', { className: 'calendar-view-task' }, open);
  item.dataset.status = task.status;
  if (overdue) item.dataset.overdue = '';
  return item;
}

/**
 * Makes `target` take a dragged task and move it to the day `dayAt` finds
 * for the drop.
 */
function takeDrops(
  scope: Pick<ItemScope, 'drag' | 'dues' | 'tasks'>,
  target: HTMLElement,
  dayAt: (event: DragEvent) => string | undefined,
): void {
  target.addEventListener('dragover', (event) => {
    if (!scope.drag.id) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    target.classList.add('drop-target');
  });
  target.addEventListener('dragleave', (event) => {
    // Crossing into an event or a task inside the day keeps the mark.
    const to = event.relatedTarget as Node | null;
    if (!to || !target.contains(to)) target.classList.remove('drop-target');
  });
  target.addEventListener('drop', (event) => {
    const id = scope.drag.id;
    if (!id) return;
    event.preventDefault();
    const task = scope.tasks().find((candidate) => candidate.id === id);
    const day = dayAt(event);
    scope.drag.end();
    if (task && day) scope.dues.move(task, day);
  });
}

/** Makes `target` take a dragged task and move it to `day`. */
export function dropTarget(
  scope: Pick<ItemScope, 'drag' | 'dues' | 'tasks'>,
  target: HTMLElement,
  day: string,
): void {
  takeDrops(scope, target, () => day);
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
  takeDrops(scope, row, (event) => {
    const cell = (event.target as HTMLElement | null)?.closest<HTMLElement>(
      '[data-day]',
    );
    if (cell?.dataset.day) return cell.dataset.day;
    const { left, width } = row.getBoundingClientRect();
    if (width <= 0) return undefined;
    const index = Math.floor(((event.clientX - left) / width) * days.length);
    return days[Math.min(days.length - 1, Math.max(0, index))];
  });
}
