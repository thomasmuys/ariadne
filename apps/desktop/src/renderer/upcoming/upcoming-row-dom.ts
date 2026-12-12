import { addDays, type Task } from '@ariadne/contracts';
import { describeEvent } from '../calendars/day-events.ts';
import { eventItem } from '../calendars/calendar-layer.ts';
import { iconButton } from '../icons.ts';
import { el } from '../dom.ts';
import { nudgedDate } from '../tasks/task-calendar.ts';
import { acceptTaskDrops, type TaskDrag } from '../tasks/task-drag.ts';
import { duePill, statusToggle } from '../task-marks/task-marks.ts';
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
  if (row.part === 'day') {
    const add = iconButton(
      'plus',
      `Add a task for ${row.title}, ${row.detail}`,
    );
    add.classList.add('small', 'upcoming-add');
    add.dataset.focusKey = row.key;
    item.append(add);
  }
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
    open.append(duePill(task.dueDate, scope.today, 'upcoming-due'));
  if (row.part === 'overdue')
    open.append(
      el('span', { className: 'visually-hidden', textContent: ', overdue' }),
    );
  open.setAttribute('aria-describedby', MOVE_HINT_ID);
  open.setAttribute(
    'aria-keyshortcuts',
    'Control+T Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown',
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

/** A task: its status circle, which finishes it, and the button that opens it; it drags. */
function taskItem(row: TaskRow, scope: RowScope): HTMLLIElement {
  const { task } = row;
  const done = task.status === 'done';
  const box = statusToggle(task, (finish) => scope.finish(task, finish));
  box.dataset.focusKey = `${row.key}:done`;
  const more = iconButton('more', `Task actions for ${task.key}`);
  more.classList.add('small', 'upcoming-more');
  more.dataset.focusKey = `${row.key}:more`;
  more.setAttribute('aria-haspopup', 'menu');
  const item = el(
    'li',
    { className: 'upcoming-task' },
    box,
    openButton(row, scope),
    more,
  );
  item.dataset.id = task.id;
  item.dataset.part = row.part;
  if (done) item.dataset.done = 'true';
  scope.drag.draggable(item, task);
  return item;
}
