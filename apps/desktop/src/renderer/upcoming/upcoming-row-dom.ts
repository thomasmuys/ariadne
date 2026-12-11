import { addDays, type Task } from '@ariadne/contracts';
import { describeEvent } from '../calendars/day-events.ts';
import { eventItem } from '../calendars/calendar-layer.ts';
import { el } from '../dom.ts';
import { nudgedDate } from '../task-calendar.ts';
import { acceptTaskDrops, type TaskDrag } from '../task-drag.ts';
import { dueText } from '../task-fields.ts';
import type { HeadRow, TaskRow, UpcomingRow } from './upcoming-rows.ts';

/** What Upcoming's rows need from the view. */
export interface RowScope {
  readonly drag: TaskDrag;
  /** Today, `YYYY-MM-DD`. */
  readonly today: string;
  /** The task's project name, when All projects shows; else undefined. */
  projectName(task: Task): string | undefined;
  openTask(id: string): void;
  /** Finishes a task, or opens it again. */
  finish(task: Task, done: boolean): void;
  /** Moves a task to `day` and offers Undo. */
  move(task: Task, day: string): void;
  /** Moves a dropped task, by its id, to `day`. */
  drop(id: string, day: string): void;
}

/** The id of the line that says how to move a task, for its description. */
export const MOVE_HINT_ID = 'upcoming-move-hint';

/** Builds the element for `row`. */
export function drawRow(row: UpcomingRow, scope: RowScope): HTMLLIElement {
  const item = (() => {
    switch (row.kind) {
      case 'head':
        return headItem(row);
      case 'event':
        return eventRow(row.shown, row.key);
      case 'task':
        return taskItem(row, scope);
      case 'empty':
        return el('li', {
          className: 'upcoming-empty',
          textContent: 'Nothing due',
        });
    }
  })();
  item.classList.add('upcoming-row');
  if (row.dropDay) {
    const day = row.dropDay;
    item.dataset.dropDay = day;
    acceptTaskDrops(scope.drag, item, (id) => scope.drop(id, day));
  }
  return item;
}

function headItem(row: HeadRow): HTMLLIElement {
  const heading = el(
    row.level === 2 ? 'h2' : 'h3',
    { className: 'upcoming-title' },
    el('span', { textContent: row.title }),
    el('span', { className: 'upcoming-detail', textContent: row.detail }),
  );
  const item = el('li', { className: 'upcoming-head' }, heading);
  item.dataset.part = row.part;
  item.dataset.level = String(row.level);
  return item;
}

/** An event; its button's focus key is the row's, which arrows and redraws find. */
function eventRow(
  shown: Parameters<typeof eventItem>[0],
  key: string,
): HTMLLIElement {
  const item = eventItem(shown);
  const open = item.querySelector<HTMLElement>('.event-open');
  if (open) open.dataset.focusKey = key;
  item.classList.add('upcoming-event');
  item.title = describeEvent(shown);
  return item;
}

/** The key, title, project and (outside the seven days) due date. */
function openButton(row: TaskRow, scope: RowScope): HTMLButtonElement {
  const { task } = row;
  const title = task.title || 'Untitled task';
  const open = el('button', { type: 'button', className: 'upcoming-open' });
  open.addEventListener('click', () => scope.openTask(task.id));
  open.dataset.focusKey = row.key;
  open.append(
    el('span', { className: 'task-key', textContent: task.key }),
    el('span', { className: 'upcoming-task-title', textContent: title }),
  );
  const project = scope.projectName(task);
  if (project)
    open.append(
      el('span', { className: 'upcoming-project', textContent: project }),
    );
  if (row.part !== 'day' && task.dueDate)
    open.append(
      el('span', {
        className: 'upcoming-due',
        textContent: dueText(task.dueDate, scope.today),
      }),
    );
  if (row.part === 'overdue')
    open.append(
      el('span', { className: 'visually-hidden', textContent: ', overdue' }),
    );
  open.setAttribute('aria-describedby', MOVE_HINT_ID);
  open.setAttribute(
    'aria-keyshortcuts',
    'Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown',
  );
  open.addEventListener('keydown', (event) => {
    if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey)
      return;
    // An overdue task moves from today, not further into the past.
    const from =
      task.dueDate === null || task.dueDate < scope.today
        ? addDays(scope.today, -1)
        : task.dueDate;
    const to = nudgedDate(from, event.key);
    if (!to) return;
    event.preventDefault();
    scope.move(task, to < scope.today ? scope.today : to);
  });
  return open;
}

/** A task: a box to finish it and the button that opens it; it drags. */
function taskItem(row: TaskRow, scope: RowScope): HTMLLIElement {
  const { task } = row;
  const done = task.status === 'done';
  const box = el('input', { type: 'checkbox', checked: done });
  box.dataset.focusKey = `${row.key}:done`;
  box.setAttribute('aria-label', `${done ? 'Reopen' : 'Finish'} ${task.key}`);
  box.addEventListener('change', () => scope.finish(task, box.checked));
  const item = el(
    'li',
    { className: 'upcoming-task' },
    box,
    openButton(row, scope),
  );
  item.dataset.id = task.id;
  item.dataset.part = row.part;
  if (done) item.dataset.done = 'true';
  scope.drag.draggable(item, task);
  return item;
}
