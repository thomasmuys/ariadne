import type { Task } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { createCalendarHead } from '../calendars/calendar-head.ts';
import {
  createCalendarLayer,
  type CalendarLayer,
} from '../calendars/calendar-layer.ts';
import type { EventRef } from '../calendars/event-details.ts';
import { localDay } from '../daily-note.ts';
import { el, keepingFocus } from '../dom.ts';
import { createEmptyState } from '../empty-state.ts';
import type { MainAreaView } from '../main-view.ts';
import type { ShowNotice } from '../notice.ts';
import { holdWhilePressed } from '../press-guard.ts';
import { TASK_MOVE_HINT } from '../tasks/task-calendar.ts';
import { createTaskDrag } from '../tasks/task-drag.ts';
import { didAction } from '../tips/actions.ts';
import { createViewHead } from '../view-head.ts';
import { createTaskDues, saveWithHost } from '../task-dates/task-dues.ts';
import { itemScope, MOVE_HINT_ID } from './calendar-items.ts';
import {
  createCalendarPlace,
  type CalendarPlace,
  listenForCalendarKeys,
} from './calendar-place.ts';
import {
  CALENDAR_RANGE_LABELS,
  CALENDAR_RANGES,
  inRange,
  rangeDays,
  rangeTitle,
  type CalendarRange,
} from './calendar-range.ts';
import { createMonthView } from './month-view.ts';
import { localGridClock } from './time-grid.ts';
import { createTimeView, type DaysShown, type TimeView } from './time-view.ts';

/** How often the line at now moves. */
const TICK_MS = 30_000;
/** Where a day opens when now is not on it: the start of a working day. */
const DAY_START_MINUTES = 8 * 60;

export interface CalendarViewOptions {
  root: HTMLElement;
  api: Pick<
    AriadneBridge,
    'call' | 'onHostEvent' | 'openExternal' | 'openWebLink'
  >;
  /** Every task, as the window last loaded them. */
  tasks(): readonly Task[];
  /** The project the sidebar shows, whose tasks the calendar shows. */
  project(): string | undefined;
  openTask(id: string): void;
  /** Opens a page: an event's meeting note. */
  openPage(id: string): void;
  /** Takes a task the host saved into the window's task list. */
  takeTask(task: Task): void;
  loadTasks(): Promise<void>;
  showNotice: ShowNotice;
  onError(error: unknown): void;
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  now?: () => Date;
}

export interface CalendarView extends MainAreaView<never> {
  show(): void;
  /** Draws the view again, after tasks or projects changed. */
  render(): void;
  /** Shows the day, week or month holding the day shown now. */
  showRange(range: CalendarRange): void;
  /** Shows the day, week or month holding today. */
  showToday(): void;
  /**
   * Shows the range holding a meeting and opens its details once its events are
   * loaded, saying so when the calendar no longer has it.
   */
  openEvent(ref: EventRef & { start: string }): void;
}

/**
 * The Calendar view: the user's calendars and the tasks due, by day, week
 * or month. Days and weeks lay timed events out on a time grid, with
 * all-day events and tasks on top, a line at now and today marked; tasks
 * move to another day by dragging them or with Alt and an arrow key.
 */
export function createCalendarView(options: CalendarViewOptions): CalendarView {
  const { root, api } = options;
  const now = options.now ?? (() => new Date());
  const clock = localGridClock;
  const today = () => localDay(now());
  const nowMinutes = () => clock.minutesOf(now().toISOString());
  const place = createCalendarPlace({
    storage: options.storage ?? localStorage,
    today,
    moved: () => {
      render();
      frame.announce(rangeTitle(place.anchor, place.range));
    },
  });
  let visible = false;
  /** The day the view was drawn for, to see midnight pass. */
  let drawnToday = '';
  let timer: ReturnType<typeof setInterval> | undefined;

  const head = createCalendarHead({
    ranges: CALENDAR_RANGES,
    labels: CALENDAR_RANGE_LABELS,
    go: (delta) => {
      didAction('calendar-button-used');
      place.act(delta === 0 ? 'today' : delta < 0 ? 'previous' : 'next');
    },
    setRange: (value) => place.setRange(value),
  });
  const layer = createCalendarLayer({
    api,
    onError: options.onError,
    changed: render,
    openPage: (id) => options.openPage(id),
  });
  const frame = createFrame(root, head.element, layer);
  const opener = createEventOpener(layer, frame.title, options.showNotice);
  const timeView = createTimeView();
  const monthView = createMonthView();

  const drag = createTaskDrag(root, () => {
    for (const target of root.querySelectorAll('.drop-target')) {
      target.classList.remove('drop-target');
    }
    render();
  });
  const guard = holdWhilePressed(root, render);
  const dues = createTaskDues({
    save: saveWithHost(api, options.takeTask),
    reload: options.loadTasks,
    tell: options.showNotice,
    onError: options.onError,
    changed: render,
  });

  function render(): void {
    if (!visible || drag.id || guard.held()) return;
    const { range, anchor } = place;
    drawnToday = today();
    const days = rangeDays(anchor, range);
    const shown: DaysShown = {
      days,
      events: layer.render(days),
      tasks: tasksByDay(options.tasks(), days, {
        project: options.project(),
        dueOf: dues.dueOf,
      }),
      scope: itemScope({
        drag,
        dues,
        today: drawnToday,
        follow: (day) => place.follow(day),
        tasks: options.tasks,
        openTask: options.openTask,
      }),
      clock,
      openDay: (day) => place.setRange('day', day),
    };
    head.render(rangeTitle(anchor, range), range);
    frame.showState(layer);
    drawKeepingFocus(root, range, () => {
      const drawn = range === 'month' ? monthView : timeView;
      // Moved out and back, the grid would lose its scroll.
      if (frame.body.firstElementChild !== drawn.element) {
        frame.body.replaceChildren(drawn.element);
        timeView.forgetScroll();
      }
      if (range === 'month') monthView.draw(shown, anchor);
      else timeView.draw(shown);
    });
    if (range !== 'month') placeNow(timeView, place, nowMinutes(), drawnToday);
    opener.drawn();
  }

  listenForCalendarKeys(root, place);

  /** Moves the line at now, and the whole view on to a new day at midnight. */
  function tick(): void {
    if (today() !== drawnToday) render();
    else if (place.range !== 'month') timeView.setNow(nowMinutes());
  }

  return {
    get visible() {
      return visible;
    },
    show() {
      visible = true;
      root.hidden = false;
      timeView.forgetScroll();
      render();
      frame.title.focus();
      clearInterval(timer);
      timer = setInterval(tick, TICK_MS);
    },
    hide() {
      visible = false;
      root.hidden = true;
      clearInterval(timer);
      drag.endStray();
      opener.cancel();
      layer.close();
    },
    render,
    dataChanged: render,
    showRange: (value) => place.setRange(value),
    showToday: () => place.act('today'),
    openEvent: (event) => opener.open(event, (day) => place.go(day)),
  };
}

/**
 * Opens a meeting's details once the events of the days drawn are in (a
 * click on its notification), saying so when the calendar no longer has it.
 */
function createEventOpener(
  layer: CalendarLayer,
  title: HTMLElement,
  showNotice: ShowNotice,
): {
  /** Asks for a meeting, then shows its day with `go`, which draws. */
  open(event: EventRef & { start: string }, go: (day: string) => void): void;
  /** The view drew: opens the meeting asked for once its events are in. */
  drawn(): void;
  cancel(): void;
} {
  let asked: EventRef | undefined;
  return {
    open({ start, ...ref }, go) {
      asked = ref;
      // An all-day date is already local, not an instant at midnight UTC.
      go(start.includes('T') ? localDay(new Date(start)) : start);
    },
    cancel() {
      asked = undefined;
    },
    drawn() {
      if (!asked || !layer.ready) return;
      const ref = asked;
      asked = undefined;
      if (!layer.open(ref, title))
        showNotice('That meeting is no longer in your calendars.');
    },
  };
}

/**
 * Puts the line at `minutes` past midnight, and scrolls a range shown for
 * the first time to now, or to the morning when today is not in it.
 */
function placeNow(
  timeView: TimeView,
  { range, anchor }: Pick<CalendarPlace, 'range' | 'anchor'>,
  minutes: number,
  today: string,
): void {
  timeView.setNow(minutes);
  timeView.scrollOnce(
    `${range}/${anchor}`,
    inRange(today, anchor, range) ? minutes : DAY_START_MINUTES,
  );
}

/** The parts around the days: the view's header, states and announcements. */
function createFrame(
  root: HTMLElement,
  head: HTMLElement,
  layer: CalendarLayer,
): {
  title: HTMLElement;
  body: HTMLElement;
  /** Says there are no calendars, or that they could not be loaded. */
  showState(layer: CalendarLayer): void;
  /** Tells screen readers what the view shows now. */
  announce(text: string): void;
} {
  const view = createViewHead();
  view.title.textContent = 'Calendar';
  const noCalendars = createEmptyState({
    text: 'Add a calendar to see your meetings here beside your tasks.',
    compact: true,
    hidden: true,
  });
  const failed = createEmptyState({
    text: 'Your calendars could not be loaded.',
    action: { label: 'Try again', run: () => layer.retry() },
    compact: true,
    hidden: true,
  });
  const hint = el('p', {
    id: MOVE_HINT_ID,
    className: 'visually-hidden',
    textContent: TASK_MOVE_HINT,
  });
  const announcer = el('p', { className: 'visually-hidden' });
  announcer.setAttribute('role', 'status');
  const body = el('div', { className: 'calendar-view-body' });
  root.append(
    view.element,
    head,
    layer.legend,
    noCalendars.element,
    failed.element,
    hint,
    announcer,
    body,
    ...layer.dialogs,
  );
  layer.follow(body);
  return {
    title: view.title,
    body,
    showState({ ready, failed: down, calendars }) {
      noCalendars.show(ready && calendars.length === 0);
      failed.show(down);
      body.setAttribute('aria-busy', String(!ready && !down));
    },
    announce(text) {
      announcer.textContent = text;
    },
  };
}

/** The tasks due on `days`, open ones first, in the project shown if any. */
function tasksByDay(
  tasks: readonly Task[],
  days: readonly string[],
  {
    project,
    dueOf,
  }: { project: string | undefined; dueOf(task: Task): string | null },
): Map<string, Task[]> {
  const shownDays = new Set(days);
  const open: [string, Task][] = [];
  const done: [string, Task][] = [];
  for (const task of tasks) {
    if (project !== undefined && task.projectId !== project) continue;
    const due = dueOf(task);
    if (due === null || !shownDays.has(due)) continue;
    (task.status === 'done' ? done : open).push([due, task]);
  }
  const byDay = new Map<string, Task[]>();
  for (const [due, task] of [...open, ...done]) {
    const list = byDay.get(due);
    if (list) list.push(task);
    else byDay.set(due, [task]);
  }
  return byDay;
}

/**
 * Redraws, keeping focus where it was; when that element went (a day that
 * is no longer shown), on the button of the range shown instead.
 */
function drawKeepingFocus(
  root: HTMLElement,
  range: CalendarRange,
  draw: () => void,
): void {
  const hadFocus = root.contains(document.activeElement);
  keepingFocus(root, draw);
  if (hadFocus && !root.contains(document.activeElement)) {
    root
      .querySelector<HTMLElement>(`[data-focus-key="calendar:${range}"]`)
      ?.focus();
  }
}
