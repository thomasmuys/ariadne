import type { Task } from '@ariadne/contracts';
import {
  daysCovered,
  describeEvent,
  type DayEvent,
} from '../calendars/day-events.ts';
import { button, el } from '../dom.ts';
import { eventButton } from '../calendars/event-details.ts';
import { taskChip } from '../task-dates/task-due-chip.ts';
import { dayName, toTime } from '../tasks/task-calendar.ts';
import { dropOnColumns, dropTarget, type ItemScope } from './calendar-items.ts';
import {
  allDayBars,
  inAllDayRow,
  layoutDay,
  MIN_BLOCK_MINUTES,
  type AllDayItem,
  type GridClock,
  type TimedBlock,
} from './time-grid.ts';

/** What a day or week shows: its days, their events and the tasks due. */
export interface DaysShown {
  days: readonly string[];
  /** Each day's events from shown calendars. */
  events: ReadonlyMap<string, readonly DayEvent[]>;
  /** Each day's tasks, by due date. */
  tasks: ReadonlyMap<string, readonly Task[]>;
  scope: ItemScope;
  clock: GridClock;
  /** Shows one day on its own. */
  openDay(day: string): void;
}

/** The day and week views: the days over a time grid with all-day events on top. */
export interface TimeView {
  readonly element: HTMLElement;
  draw(shown: DaysShown): void;
  /** Moves the line at now to `minutes` past midnight. */
  setNow(minutes: number): void;
  /**
   * Scrolls the grid so `minutes` past midnight is near the top, unless it
   * already did for `key` (the range shown): a redraw keeps the scroll.
   */
  scrollOnce(key: string, minutes: number): void;
  /** The grid was out of the page and lost its scroll: the next `scrollOnce` scrolls. */
  forgetScroll(): void;
}

type RowItem =
  { kind: 'event'; shown: DayEvent } | { kind: 'task'; task: Task };

/** Below this, an event shows its title and time on one line. */
const SHORT_MINUTES = 60;

/** "9 AM" or "09" for an hour of the day, as this computer writes hours. */
function hourLabel(hour: number): string {
  return new Date(2026, 0, 1, hour).toLocaleTimeString(undefined, {
    hour: 'numeric',
  });
}

/** A length of the grid: `minutes` in hours of `--hour-height`. */
const hours = (minutes: number) =>
  `calc(var(--hour-height) * ${(minutes / 60).toFixed(4)})`;

export function createTimeView(): TimeView {
  const head = el('div', { className: 'time-head' });
  const allDay = el('div', { className: 'time-all-day' });
  const body = el('div', { className: 'time-body' });
  const scroll = el('div', { className: 'time-scroll' }, body);
  // A long day's events scroll here, under the days and all-day events.
  scroll.tabIndex = 0;
  scroll.setAttribute('aria-label', 'Times of day');
  scroll.setAttribute('role', 'region');
  const element = el('div', { className: 'time-view' }, head, allDay, scroll);
  const nowLine = el('div', { className: 'time-now' });
  nowLine.setAttribute('aria-hidden', 'true');
  const gutter = el(
    'div',
    { className: 'time-gutter' },
    ...Array.from({ length: 23 }, (_, index) => {
      const label = el('span', { textContent: hourLabel(index + 1) });
      label.style.top = hours((index + 1) * 60);
      return label;
    }),
  );
  gutter.setAttribute('aria-hidden', 'true');
  let scrolledFor = '';

  return {
    element,
    draw(shown) {
      element.style.setProperty('--days', String(shown.days.length));
      element.dataset.days = String(shown.days.length);
      head.replaceChildren(
        el('span'),
        ...shown.days.map((day) => dayHead(shown, day)),
      );
      allDay.replaceChildren(...allDayRow(shown));
      body.replaceChildren(
        gutter,
        ...shown.days.map((day) => dayColumn(shown, day, nowLine)),
      );
    },
    setNow(minutes) {
      nowLine.style.top = hours(minutes);
    },
    forgetScroll() {
      scrolledFor = '';
    },
    scrollOnce(key, minutes) {
      if (scrolledFor === key) return;
      scrolledFor = key;
      const hour = scroll.scrollHeight / 24;
      scroll.scrollTop = Math.max(0, (minutes / 60) * hour - hour);
    },
  };
}

/** A day's name over its column, which opens the day on its own. */
function dayHead(shown: DaysShown, day: string): HTMLElement {
  const isToday = day === shown.scope.today;
  const date = new Date(toTime(day));
  const open = button('', () => shown.openDay(day), {
    className: 'quiet time-day-name',
    title: `Show ${dayName(day)}`,
  });
  open.dataset.focusKey = `calendar:day:${day}`;
  open.setAttribute('aria-label', `${dayName(day)}${isToday ? ', today' : ''}`);
  open.append(
    el('span', {
      className: 'time-weekday',
      textContent: date.toLocaleDateString(undefined, {
        weekday: 'short',
        timeZone: 'UTC',
      }),
    }),
    el('span', {
      className: 'time-date',
      textContent: String(date.getUTCDate()),
    }),
  );
  if (isToday) open.setAttribute('aria-current', 'date');
  return open;
}

/** The all-day row: its label and the bars of events and tasks over the days. */
function allDayRow(shown: DaysShown): HTMLElement[] {
  const items: AllDayItem<RowItem>[] = [];
  const seen = new Set<string>();
  for (const day of shown.days) {
    for (const event of shown.events.get(day) ?? []) {
      const key = `${event.event.calendarId}/${event.event.id}`;
      if (!inAllDayRow(event) || seen.has(key)) continue;
      seen.add(key);
      items.push({
        item: { kind: 'event', shown: event },
        ...daysCovered(event.event, shown.clock),
      });
    }
  }
  for (const day of shown.days) {
    for (const task of shown.tasks.get(day) ?? []) {
      items.push({ item: { kind: 'task', task }, first: day, last: day });
    }
  }
  const bars = el('ul', { className: 'time-all-day-bars' });
  bars.setAttribute('aria-label', 'All day');
  const cells = shown.days.map((day, index) => {
    const cell = el('div', { className: 'time-all-day-cell' });
    cell.style.gridColumn = String(index + 1);
    cell.dataset.day = day;
    if (day === shown.scope.today) cell.dataset.today = '';
    return cell;
  });
  const laid = allDayBars(items, shown.days);
  for (const bar of laid) {
    const li =
      bar.item.kind === 'task'
        ? taskChip(shown.scope, bar.item.task)
        : allDayEvent(bar.item.shown);
    li.style.gridColumn = `${bar.start + 1} / ${bar.end + 2}`;
    li.style.gridRow = String(bar.lane + 1);
    if (bar.continuesBefore) li.dataset.continuesBefore = '';
    if (bar.continuesAfter) li.dataset.continuesAfter = '';
    bars.append(li);
  }
  const lanes = Math.max(1, ...laid.map((bar) => bar.lane + 1));
  for (const cell of cells) cell.style.gridRow = `1 / ${lanes + 1}`;
  const area = el('div', { className: 'time-all-day-area' }, ...cells, bars);
  dropOnColumns(shown.scope, area, shown.days);
  return [
    el('span', { className: 'time-all-day-label', textContent: 'All day' }),
    area,
  ];
}

/** An all-day event, or one a day or longer, as a bar in its calendar's colour. */
function allDayEvent(shown: DayEvent): HTMLLIElement {
  const text = describeEvent(shown);
  const title = el('span', {
    className: 'time-event-title',
    textContent: shown.event.title || 'Busy',
  });
  title.setAttribute('aria-hidden', 'true');
  const item = el(
    'li',
    { className: 'time-all-day-event', title: text },
    eventButton(
      shown.event,
      'time-event-open',
      title,
      el('span', { className: 'visually-hidden', textContent: text }),
    ),
  );
  item.dataset.color = shown.calendar.color;
  return item;
}

/** One day's column of the time grid, with its timed events side by side. */
function dayColumn(
  shown: DaysShown,
  day: string,
  nowLine: HTMLElement,
): HTMLElement {
  const list = el(
    'ul',
    { className: 'time-events' },
    ...layoutDay(shown.events.get(day) ?? [], day, shown.clock).map((block) =>
      timedEvent(block, shown.clock),
    ),
  );
  const column = el('div', { className: 'time-day' }, list);
  column.setAttribute('role', 'group');
  column.setAttribute('aria-label', dayName(day));
  if (day === shown.scope.today) {
    column.dataset.today = '';
    column.append(nowLine);
  }
  dropTarget(shown.scope, column, day);
  return column;
}

/** A timed event placed in its column, in its calendar's colour. */
function timedEvent(block: TimedBlock, clock: GridClock): HTMLLIElement {
  const { shown, top, bottom } = block;
  const text = describeEvent(shown, clock);
  const times = `${clock.timeOf(shown.event.start)} – ${clock.timeOf(shown.event.end)}`;
  const parts = [
    el('span', {
      className: 'time-event-title',
      textContent: shown.event.title || 'Busy',
    }),
    el('span', { className: 'time-event-time', textContent: times }),
  ];
  if (shown.event.location) {
    parts.push(
      el('span', {
        className: 'time-event-place',
        textContent: shown.event.location,
      }),
    );
  }
  for (const part of parts) part.setAttribute('aria-hidden', 'true');
  const item = el(
    'li',
    { className: 'time-event', title: text },
    eventButton(
      shown.event,
      'time-event-open',
      ...parts,
      el('span', { className: 'visually-hidden', textContent: text }),
    ),
  );
  item.dataset.color = shown.calendar.color;
  if (bottom - top < SHORT_MINUTES) item.dataset.short = '';
  item.style.top = hours(top);
  item.style.height = hours(Math.max(bottom - top, MIN_BLOCK_MINUTES));
  item.style.left = `${(block.column / block.columns) * 100}%`;
  item.style.width = `${(block.span / block.columns) * 100}%`;
  return item;
}
