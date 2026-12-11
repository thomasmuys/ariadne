import type { Task } from '@ariadne/contracts';
import {
  createCalendarLayer,
  eventItem,
  type CalendarLayer,
} from '../../calendars/calendar-layer.ts';
import { createCalendarHead } from '../../calendars/calendar-head.ts';
import type { DayEvent } from '../../calendars/day-events.ts';
import { el } from '../../dom.ts';
import {
  byDueDate,
  CALENDAR_KEY,
  CALENDAR_MODE_LABELS,
  CALENDAR_MODES,
  calendarTitle,
  calendarWeeks,
  DAY_LIMIT,
  dayName,
  inMonth,
  parseCalendarMode,
  shiftAnchor,
  TASK_MOVE_HINT,
  weekdayNames,
  type CalendarMode,
} from '../task-calendar.ts';
import type { TaskControls } from '../task-controls.ts';
import {
  acceptTaskDrops,
  createTaskDrag,
  type TaskDrag,
} from '../task-drag.ts';
import { sortTasks } from '../task-fields.ts';
import { visible, type TasksContext } from '../tasks-context.ts';
import {
  createVirtualList,
  markPosition,
} from '../../virtual-list/virtual-list.ts';
import type { ShowNotice } from '../../notice.ts';
import { taskChip } from '../../task-dates/task-due-chip.ts';
import { createTaskDues, type TaskDues } from '../../task-dates/task-dues.ts';

export interface TaskCalendar {
  readonly element: HTMLElement;
  /** The task being dragged, if any. Redraws wait while one is. */
  readonly dragging: string | undefined;
  /** Ends a drag the task never heard the end of. */
  endStrayDrag(): void;
  /** Draws the calendar, or empties it when another layout shows. */
  render(): void;
  /** The dialogs of calendars and events, for the view to place. */
  readonly dialogs: readonly HTMLElement[];
  /** Closes the calendar dialogs and stops following calendar changes. */
  close(): void;
}

/** What the parts of the calendar share with the view that draws them. */
interface CalendarScope {
  readonly context: TasksContext;
  readonly controls: TaskControls;
  readonly drag: TaskDrag;
  readonly mode: CalendarMode;
  readonly anchor: string;
  readonly dues: TaskDues;
  /** Moves a task to `due`, following it past the days shown. */
  setDue(task: Task, due: string | null): void;
  /** Shows `day` from the next draw on, when a task moves there. */
  follow(day: string): void;
  /** Shows the week holding `day`. */
  showWeek(day: string): void;
}

const HINT_ID = 'task-calendar-hint';

/**
 * The tasks on a month or week calendar by due date, with the tasks that
 * have none in a list beside it. Dragging a task to a day, or Alt and an
 * arrow key, changes its due date; dropping it on the list clears it.
 */
export function createTaskCalendar(
  context: TasksContext,
  controls: TaskControls,
  /** Draws what waited for the drag to end. */
  drawWaiting: () => void,
  /** The window's notice bar, which offers Undo after a move. */
  notify?: ShowNotice,
): TaskCalendar {
  const { root, storage } = context;
  let mode: CalendarMode = 'month';
  try {
    mode = parseCalendarMode(storage.getItem(CALENDAR_KEY));
  } catch {
    // Storage unavailable: a month.
  }
  let anchor = context.today();
  const dues = calendarDues(context, notify);

  const head = createCalendarHead({
    ranges: CALENDAR_MODES,
    labels: CALENDAR_MODE_LABELS,
    go: (delta) =>
      go(delta === 0 ? context.today() : shiftAnchor(anchor, mode, delta)),
    setRange: (value) => setMode(value),
  });
  const hint = el('p', {
    id: HINT_ID,
    className: 'task-board-hint',
    textContent: TASK_MOVE_HINT,
  });
  const grid = el('div', { className: 'calendar-grid' });
  const undated = el('section', { className: 'calendar-undated' });
  undated.setAttribute('aria-labelledby', 'calendar-undated-title');
  const body = el('div', { className: 'calendar-body' }, grid, undated);
  const layer: CalendarLayer = createCalendarLayer({
    api: context.api,
    onError: context.onError,
    changed: () => context.render(),
    openPage: (id) => context.openPage(id),
  });
  const element = document.createElement('div');
  element.className = 'task-calendar';
  element.append(head.element, layer.legend, hint, body);
  layer.follow(body);

  const drag = createTaskDrag(root, () => {
    for (const target of root.querySelectorAll('.drop-target')) {
      target.classList.remove('drop-target');
    }
    drawWaiting();
  });
  const scope = (): CalendarScope => ({
    context,
    controls,
    drag,
    mode,
    anchor,
    dues,
    setDue,
    follow,
    showWeek: (day) => setMode('week', day),
  });
  dropTarget(scope(), undated, null);
  let current = scope();
  const noDate = createUndatedList(undated, () => current);

  /** Shows the month or week holding `day`, and says which. */
  function go(day: string): void {
    anchor = day;
    context.render();
    context.announce(calendarTitle(anchor, mode));
  }

  function setMode(value: CalendarMode, day = anchor): void {
    mode = value;
    try {
      storage.setItem(CALENDAR_KEY, value);
    } catch {
      // Not remembered, but the calendar still changes.
    }
    go(day);
  }

  /** Shows `day` from the next draw on, when a task moves there. */
  function follow(day: string): void {
    // Follow a task moved by key past the days shown, so focus stays on it.
    if (!calendarWeeks(anchor, mode).flat().includes(day)) anchor = day;
  }

  /** Sends a new due date; the calendar shows it until the host answers. */
  function setDue(task: Task, due: string | null): void {
    if (due && dues.dueOf(task) !== due) follow(due);
    dues.move(task, due);
  }

  return {
    element,
    get dragging() {
      return drag.id;
    },
    endStrayDrag: () => drag.endStray(),
    dialogs: layer.dialogs,
    close: () => layer.close(),
    render() {
      element.hidden = context.layout !== 'calendar';
      if (element.hidden) {
        grid.replaceChildren();
        noDate.show([]);
        layer.close();
        return;
      }
      head.render(calendarTitle(anchor, mode), mode);
      const now = scope();
      current = now;
      const { days, undated: none } = byDueDate(
        sortTasks(visible(context), context.filters.sort, context.fields),
        now.dues.dueOf,
      );
      const shownDays = calendarWeeks(anchor, mode).flat();
      const events = layer.render(shownDays);
      grid.dataset.mode = mode;
      grid.replaceChildren(
        weekdayRow(),
        ...shownDays.map((day) =>
          dayCell(now, day, {
            tasks: days.get(day) ?? [],
            events: events.get(day) ?? [],
          }),
        ),
      );
      noDate.show(none);
    },
  };
}

/**
 * The calendar's due dates on their way, sent through the view's own field
 * changes. Undo shows in the notice bar when there is one.
 */
function calendarDues(context: TasksContext, notify?: ShowNotice): TaskDues {
  return createTaskDues({
    save: (task, due, sent) =>
      new Promise((onDone) =>
        context.setFields(task, { dueDate: due }, onDone, sent),
      ),
    // `sendFields` reports a refusal and lists the tasks again itself, so
    // this save always resolves and the store never reloads for it.
    reload: () => context.refresh(),
    // The notice bar speaks too: say it once.
    tell: (text, undo) =>
      notify ? notify(text, undo) : context.announce(text),
    onError: context.onError,
    changed: () => context.render(),
  });
}

/** Makes `target` take a dragged task and give it the date `due`. */
function dropTarget(
  { context, drag, setDue }: Pick<CalendarScope, 'context' | 'drag' | 'setDue'>,
  target: HTMLElement,
  due: string | null,
): void {
  acceptTaskDrops(drag, target, (id) => {
    const task = context.tasks.find((t) => t.id === id);
    if (task) setDue(task, due);
  });
}

function weekdayRow(): HTMLElement {
  const row = document.createElement('div');
  row.className = 'calendar-weekdays';
  row.setAttribute('aria-hidden', 'true');
  row.append(
    ...weekdayNames().map((text) => {
      const name = document.createElement('span');
      name.textContent = text;
      return name;
    }),
  );
  return row;
}

/**
 * One day: its date, its calendars' events and its tasks, and in a month
 * "+N more" past a few.
 */
function dayCell(
  scope: CalendarScope,
  day: string,
  { tasks, events }: { tasks: readonly Task[]; events: readonly DayEvent[] },
): HTMLElement {
  const { context, mode, anchor } = scope;
  // A group, not a section: a month of regions floods landmark navigation.
  const cell = document.createElement('div');
  cell.setAttribute('role', 'group');
  cell.className = 'calendar-day';
  cell.dataset.day = day;
  if (mode === 'month' && !inMonth(day, anchor)) cell.dataset.outside = '';
  const isToday = day === context.today();
  if (isToday) cell.dataset.today = '';
  const heading = document.createElement('h3');
  heading.id = `calendar-${day}`;
  const number = document.createElement('span');
  number.setAttribute('aria-hidden', 'true');
  number.textContent = String(Number(day.slice(8)));
  const name = document.createElement('span');
  name.className = 'visually-hidden';
  name.textContent = `${dayName(day)}${isToday ? ', today' : ''}`;
  heading.append(number, name);
  cell.setAttribute('aria-labelledby', heading.id);
  const list = document.createElement('ul');
  const total = events.length + tasks.length;
  const folded = mode === 'month' && total > DAY_LIMIT;
  // Events come first, so a folded day keeps the meetings in sight.
  const room = folded ? DAY_LIMIT - 1 : total;
  const shownEvents = events.slice(0, room);
  const shown = tasks.slice(0, room - shownEvents.length);
  list.append(
    ...shownEvents.map(eventItem),
    ...shown.map((task) => taskItem(scope, task)),
  );
  cell.append(heading, list);
  if (folded) {
    cell.append(
      moreButton(scope, day, {
        tasks,
        shown: shown.length,
        rest: total - room,
      }),
    );
  }
  dropTarget(scope, cell, day);
  return cell;
}

/**
 * Shows the week of a full day, with focus on the first task folded, or on
 * the month switch when only events were folded.
 */
function moreButton(
  scope: CalendarScope,
  day: string,
  {
    tasks,
    shown,
    rest,
  }: { tasks: readonly Task[]; shown: number; rest: number },
): HTMLButtonElement {
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'quiet small calendar-more';
  more.dataset.focusKey = `calendar:more:${day}`;
  more.textContent = `+${rest} more`;
  more.setAttribute('aria-label', `${rest} more on ${dayName(day)}`);
  more.addEventListener('click', () => {
    scope.showWeek(day);
    const first = tasks[shown];
    scope.context.focusKey(first ? `${first.id}:open` : 'calendar:month');
  });
  return more;
}

/**
 * The tasks with no date, which a drop onto the list also leaves. A long
 * list draws only the tasks in view.
 */
function createUndatedList(
  section: HTMLElement,
  scope: () => CalendarScope,
): { show(tasks: readonly Task[]): void } {
  const heading = document.createElement('h3');
  heading.id = 'calendar-undated-title';
  const list = document.createElement('ul');
  const empty = document.createElement('p');
  empty.className = 'calendar-empty';
  empty.textContent = 'Every task shown has a date.';
  section.append(heading, list, empty);
  let size = 0;
  const rows = createVirtualList<Task>({
    container: list,
    key: (task) => task.id,
    render: (task, index) => {
      return markPosition(taskItem(scope(), task), index, size);
    },
    spacer: () => document.createElement('li'),
    keep: () => [scope().drag.id],
    // A task with its date field below the title, in task-calendar.css.
    rowHeight: 58,
  });
  return {
    show(tasks) {
      size = tasks.length;
      heading.textContent = `No date (${tasks.length})`;
      empty.hidden = tasks.length > 0;
      rows.setItems(tasks);
    },
  };
}

/**
 * A task in a day, moved by dragging or with Alt and an arrow key; or in
 * the list of tasks with no date, with a field to give it one.
 */
function taskItem(scope: CalendarScope, task: Task): HTMLLIElement {
  const { context } = scope;
  const item = taskChip(
    {
      prefix: 'calendar',
      hintId: HINT_ID,
      today: context.today(),
      drag: scope.drag,
      dues: scope.dues,
      focusKey: (shown) => `${shown.id}:open`,
      titleOf: (shown) => context.typing.get(shown.id) ?? shown.title,
      openTask: (shown) => context.run(context.openTask(shown.id)),
      follow: scope.follow,
    },
    task,
  );
  if (scope.dues.dueOf(task) === null) {
    item.append(scope.controls.fieldControls(task, task.id).due);
  }
  return item;
}
