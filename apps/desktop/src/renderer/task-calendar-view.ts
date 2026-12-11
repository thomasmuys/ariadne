import type { Task } from '@ariadne/contracts';
import {
  createCalendarLayer,
  eventItem,
  type CalendarLayer,
} from './calendars/calendar-layer.ts';
import type { DayEvent } from './calendars/day-events.ts';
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
  nudgedDate,
  parseCalendarMode,
  shiftAnchor,
  weekdayNames,
  type CalendarMode,
} from './task-calendar.ts';
import type { TaskControls } from './task-controls.ts';
import { createTaskDrag, type TaskDrag } from './task-drag.ts';
import { isOverdue, sortTasks } from './task-fields.ts';
import { visible, type TasksContext } from './tasks-context.ts';
import { createVirtualList } from './virtual-list/virtual-list.ts';

export interface TaskCalendar {
  readonly element: HTMLElement;
  /** The task being dragged, if any. Redraws wait while one is. */
  readonly dragging: string | undefined;
  /** Ends a drag the task never heard the end of. */
  endStrayDrag(): void;
  /** Draws the calendar, or empties it when another layout shows. */
  render(): void;
  /** The dialog that manages calendar subscriptions, for the view to place. */
  readonly dialog: HTMLElement;
  /** Closes the calendars dialog and stops following calendar changes. */
  close(): void;
}

/** A due date sent and not answered yet, and how many are on their way. */
interface PendingDue {
  due: string | null;
  count: number;
  /** Numbers the sends, so the newest one is known. */
  latest: number;
}

/** What the parts of the calendar share with the view that draws them. */
interface CalendarScope {
  readonly context: TasksContext;
  readonly controls: TaskControls;
  readonly drag: TaskDrag;
  readonly mode: CalendarMode;
  readonly anchor: string;
  /** A task's due date, with a change still on its way to the host. */
  dueOf(task: Task): string | null;
  setDue(task: Task, due: string | null): void;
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
): TaskCalendar {
  const { root, storage } = context;
  let mode: CalendarMode = 'month';
  try {
    mode = parseCalendarMode(storage.getItem(CALENDAR_KEY));
  } catch {
    // Storage unavailable: a month.
  }
  let anchor = context.today();
  const dues = createPendingDues(context);

  const head = createCalendarHead({
    go: (delta) =>
      go(delta === 0 ? context.today() : shiftAnchor(anchor, mode, delta)),
    setMode: (value) => setMode(value),
  });
  const hint = document.createElement('p');
  hint.id = HINT_ID;
  hint.className = 'task-board-hint';
  hint.textContent =
    'Drag a task to another day, or press Alt and an arrow key on it to move it by a day or a week.';
  const grid = document.createElement('div');
  grid.className = 'calendar-grid';
  const undated = document.createElement('section');
  undated.className = 'calendar-undated';
  undated.setAttribute('aria-labelledby', 'calendar-undated-title');
  const body = document.createElement('div');
  body.className = 'calendar-body';
  body.append(grid, undated);
  const layer: CalendarLayer = createCalendarLayer({
    api: context.api,
    onError: context.onError,
    changed: () => context.render(),
  });
  const element = document.createElement('div');
  element.className = 'task-calendar';
  element.append(head.element, layer.legend, hint, body);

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
    dueOf: dues.dueOf,
    setDue,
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

  /** Sends a new due date; the calendar shows it until the host answers. */
  function setDue(task: Task, due: string | null): void {
    if (dues.dueOf(task) === due) return;
    dues.send(task, due);
    // Follow a task moved by key past the days shown, so focus stays on it.
    if (due && !calendarWeeks(anchor, mode).flat().includes(due)) anchor = due;
    context.render();
    context.announce(
      due ? `${task.key} due ${dayName(due)}.` : `${task.key} has no date.`,
    );
  }

  return {
    element,
    get dragging() {
      return drag.id;
    },
    endStrayDrag: () => drag.endStray(),
    dialog: layer.dialog,
    close: () => layer.close(),
    render() {
      element.hidden = context.layout !== 'calendar';
      if (element.hidden) {
        grid.replaceChildren();
        noDate.show([]);
        layer.close();
        return;
      }
      head.render(anchor, mode);
      const now = scope();
      current = now;
      const { days, undated: none } = byDueDate(
        sortTasks(visible(context), context.filters.sort, context.fields),
        now.dueOf,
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
 * Due dates on their way to the host, by task id. They show until the last
 * answer lands, so an older answer never moves a task back.
 */
function createPendingDues(context: TasksContext) {
  const pending = new Map<string, PendingDue>();

  /**
   * Settles a send once every answer for the task is in. When the last one
   * to land is not the newest send, it may carry an older date: the host
   * applied the sends in order, so a fresh list has the newest.
   */
  function answered(id: string, sent: number): void {
    const now = pending.get(id);
    if (!now) return;
    now.count -= 1;
    if (now.count > 0) return;
    if (sent === now.latest) {
      pending.delete(id);
      return;
    }
    context.run(
      context.refresh().finally(() => {
        if (pending.get(id)?.count === 0) pending.delete(id);
        context.render();
      }),
    );
  }

  return {
    /** A task's due date, with a change still on its way. */
    dueOf(task: Task): string | null {
      const sent = pending.get(task.id);
      return sent ? sent.due : task.dueDate;
    },
    send(task: Task, due: string | null): void {
      const before = pending.get(task.id);
      const sent = (before?.latest ?? 0) + 1;
      pending.set(task.id, {
        due,
        count: (before?.count ?? 0) + 1,
        latest: sent,
      });
      context.setFields(task, { dueDate: due }, () => answered(task.id, sent));
    },
  };
}

/** Buttons to turn the calendar, its title, and the month or week switch. */
function createCalendarHead(actions: {
  /** Shows the next (1) or previous (-1) month or week, or today (0). */
  go(delta: number): void;
  setMode(mode: CalendarMode): void;
}) {
  const navButton = (text: string, delta: number, key: string) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'small';
    button.textContent = text;
    button.dataset.focusKey = `calendar:${key}`;
    button.addEventListener('click', () => actions.go(delta));
    return button;
  };
  const previous = navButton('Previous', -1, 'previous');
  const next = navButton('Next', 1, 'next');
  const nav = document.createElement('div');
  nav.className = 'calendar-nav';
  nav.append(previous, navButton('Today', 0, 'today'), next);
  const title = document.createElement('h2');
  title.className = 'calendar-title';
  const modes = document.createElement('div');
  modes.className = 'task-layouts calendar-modes';
  modes.setAttribute('role', 'group');
  modes.setAttribute('aria-label', 'Calendar range');
  const modeButtons = CALENDAR_MODES.map((value) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.mode = value;
    button.dataset.focusKey = `calendar:${value}`;
    button.textContent = CALENDAR_MODE_LABELS[value];
    button.addEventListener('click', () => actions.setMode(value));
    return button;
  });
  modes.append(...modeButtons);
  const element = document.createElement('div');
  element.className = 'calendar-head';
  element.append(nav, title, modes);
  return {
    element,
    render(anchor: string, mode: CalendarMode) {
      title.textContent = calendarTitle(anchor, mode);
      previous.setAttribute('aria-label', `Previous ${mode}`);
      next.setAttribute('aria-label', `Next ${mode}`);
      for (const button of modeButtons) {
        button.setAttribute(
          'aria-pressed',
          String(button.dataset.mode === mode),
        );
      }
    },
  };
}

/** Makes `target` take a dragged task and give it the date `due`. */
function dropTarget(
  { context, drag, setDue }: Pick<CalendarScope, 'context' | 'drag' | 'setDue'>,
  target: HTMLElement,
  due: string | null,
): void {
  target.addEventListener('dragover', (event) => {
    if (!drag.id) return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    target.classList.add('drop-target');
  });
  target.addEventListener('dragleave', (event) => {
    // Crossing into a task inside the day keeps the mark.
    const to = event.relatedTarget as Node | null;
    if (!to || !target.contains(to)) target.classList.remove('drop-target');
  });
  target.addEventListener('drop', (event) => {
    if (!drag.id) return;
    event.preventDefault();
    const task = context.tasks.find((t) => t.id === drag.id);
    drag.end();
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
      const item = taskItem(scope(), task);
      item.setAttribute('aria-posinset', String(index + 1));
      item.setAttribute('aria-setsize', String(size));
      return item;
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
  const { context, controls, drag } = scope;
  const item = document.createElement('li');
  item.className = 'calendar-task';
  item.dataset.id = task.id;
  item.dataset.status = task.status;
  const due = scope.dueOf(task);
  const open = document.createElement('button');
  open.type = 'button';
  open.className = 'calendar-task-open';
  open.dataset.focusKey = `${task.id}:open`;
  // The button drags, not the item: a draggable parent breaks selecting
  // text in the date field beside it.
  drag.draggable(open, task);
  const key = document.createElement('span');
  key.className = 'task-key';
  key.textContent = task.key;
  const name = document.createElement('span');
  name.className = 'calendar-task-title';
  name.textContent = context.typing.get(task.id) ?? task.title;
  if (!name.textContent) name.textContent = 'Untitled';
  open.append(key, name);
  // A short day cuts the title; the tooltip has all of it.
  open.title = `${task.key} ${name.textContent}`;
  if (isOverdue({ ...task, dueDate: due }, context.today())) {
    item.dataset.overdue = 'true';
    const late = document.createElement('span');
    late.className = 'visually-hidden';
    late.textContent = ', overdue';
    open.append(late);
  }
  open.addEventListener('click', () => context.run(context.openTask(task.id)));
  item.append(open);
  if (due === null) {
    item.append(controls.fieldControls(task, task.id).due);
    return item;
  }
  open.setAttribute('aria-describedby', HINT_ID);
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
    scope.setDue(task, to);
  });
  return item;
}
