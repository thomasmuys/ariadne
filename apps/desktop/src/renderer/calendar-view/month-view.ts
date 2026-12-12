import { eventItem } from '../calendars/calendar-layer.ts';
import { button, el } from '../dom.ts';
import { dayName, inMonth, weekdayNames } from '../tasks/task-calendar.ts';
import { taskChip } from '../task-dates/task-due-chip.ts';
import { dropTarget } from './calendar-items.ts';
import type { DaysShown } from './time-view.ts';

/** Events and tasks a day of the month shows; past that, "+N more". */
const MONTH_DAY_ITEMS = 4;

/** The month view: every week that touches the month, a cell a day. */
export interface MonthView {
  readonly element: HTMLElement;
  /** Draws the month holding `anchor`. */
  draw(shown: DaysShown, anchor: string): void;
}

export function createMonthView(): MonthView {
  const weekdays = el(
    'div',
    { className: 'month-weekdays' },
    ...weekdayNames().map((name) => el('span', { textContent: name })),
  );
  weekdays.setAttribute('aria-hidden', 'true');
  const grid = el('div', { className: 'month-grid' });
  const element = el('div', { className: 'month-view' }, weekdays, grid);
  return {
    element,
    draw(shown, anchor) {
      grid.style.setProperty('--weeks', String(shown.days.length / 7));
      grid.replaceChildren(
        ...shown.days.map((day) => monthDay(shown, day, anchor)),
      );
    },
  };
}

/** One day of the month: its number, which opens the day, and what is on. */
function monthDay(shown: DaysShown, day: string, anchor: string): HTMLElement {
  const isToday = day === shown.scope.today;
  const name = `${dayName(day)}${isToday ? ', today' : ''}`;
  const number = button(
    String(Number(day.slice(8))),
    () => shown.openDay(day),
    {
      className: 'quiet month-day-number',
      title: `Show ${dayName(day)}`,
    },
  );
  number.dataset.focusKey = `calendar:day:${day}`;
  number.setAttribute('aria-label', name);
  if (isToday) number.setAttribute('aria-current', 'date');
  const events = shown.events.get(day) ?? [];
  const tasks = shown.tasks.get(day) ?? [];
  const total = events.length + tasks.length;
  // The last line says how many more there are, when they don't all fit.
  const room = total > MONTH_DAY_ITEMS ? MONTH_DAY_ITEMS - 1 : total;
  const shownEvents = events.slice(0, room);
  const shownTasks = tasks.slice(0, room - shownEvents.length);
  const list = el(
    'ul',
    {},
    ...shownEvents.map(eventItem),
    ...shownTasks.map((task) => taskChip(shown.scope, task)),
  );
  // A group, not a section: a month of regions floods landmark navigation.
  const cell = el('div', { className: 'month-day' }, number, list);
  cell.setAttribute('role', 'group');
  cell.setAttribute('aria-label', name);
  cell.dataset.day = day;
  if (isToday) cell.dataset.today = '';
  if (!inMonth(day, anchor)) cell.dataset.outside = '';
  if (total > room) {
    const more = button(`+${total - room} more`, () => shown.openDay(day), {
      className: 'quiet small month-more',
    });
    more.dataset.focusKey = `calendar:more:${day}`;
    more.setAttribute('aria-label', `${total - room} more on ${dayName(day)}`);
    cell.append(more);
  }
  dropTarget(shown.scope, cell, day);
  return cell;
}
