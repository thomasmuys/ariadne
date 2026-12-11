import { el } from '../../dom.ts';
import { iconButton } from '../../icons.ts';
import {
  calendarTitle,
  calendarWeeks,
  dayName,
  inMonth,
  weekdayNames,
} from '../../tasks/task-calendar.ts';
import { addMonthsKeepingDate, movedDay } from './days.ts';

export interface MonthGridOptions {
  /** Ids inside the panel start with this. */
  readonly id: string;
  /** The day set now, or `''`. */
  readonly value: string;
  readonly today: string;
  /** A day was clicked, or Enter or Space pressed on it. */
  pick(day: string): void;
}

export interface MonthGrid {
  /** The month's name with Previous and Next month, then the grid. */
  readonly elements: HTMLElement[];
  /** What Tab stops at: the two month buttons and the day the keys are on. */
  stops(): HTMLElement[];
  /** Moves the keys to `day`, turning the month when it is in another. */
  setCursor(day: string, focus: boolean): void;
  /** Focuses the day the keys are on. */
  focusCursor(): void;
  /** Acts on a key pressed on a day; false when it isn't one of its keys. */
  key(event: KeyboardEvent): boolean;
}

/**
 * A month of days as a grid (Monday first, as the app's calendars), with
 * one tab stop: arrows move by a day and a week, Home and End to the week's
 * ends, Page Up and Page Down by a month (a year with Shift).
 */
export function createMonthGrid(options: MonthGridOptions): MonthGrid {
  const { today, value } = options;
  const title = el('span', {
    id: `${options.id}-title`,
    className: 'date-picker-title',
  });
  title.setAttribute('aria-live', 'polite');
  const previous = iconButton('chevronLeft', 'Previous month', 'Page Up');
  const next = iconButton('chevronRight', 'Next month', 'Page Down');
  const body = el('tbody');
  const headings = el(
    'tr',
    {},
    ...weekdayNames().map((name) =>
      el('th', { scope: 'col', textContent: name }),
    ),
  );
  const grid = el(
    'table',
    { className: 'date-picker-grid' },
    el('thead', {}, headings),
    body,
  );
  grid.setAttribute('role', 'grid');
  grid.setAttribute('aria-labelledby', title.id);

  /** The day the keys are on; its month shows. */
  let cursor = value || today;
  let shown = '';
  const cellOf = (day: string) =>
    body.querySelector<HTMLTableCellElement>(`td[data-day="${day}"]`);

  function dayCell(day: string): HTMLTableCellElement {
    const cell = el('td', { textContent: String(Number(day.slice(8))) });
    cell.dataset.day = day;
    cell.tabIndex = day === cursor ? 0 : -1;
    cell.setAttribute('aria-label', dayName(day));
    cell.setAttribute('aria-selected', String(day === value));
    if (day === today) cell.setAttribute('aria-current', 'date');
    if (!inMonth(day, cursor)) cell.dataset.outside = 'true';
    cell.addEventListener('click', () => options.pick(day));
    return cell;
  }

  function drawMonth(): void {
    shown = cursor.slice(0, 7);
    title.textContent = calendarTitle(cursor, 'month');
    body.replaceChildren(
      ...calendarWeeks(cursor, 'month').map((week) =>
        el('tr', {}, ...week.map(dayCell)),
      ),
    );
  }

  function setCursor(day: string, focus: boolean): void {
    const before = cursor;
    cursor = day;
    if (day.slice(0, 7) !== shown) drawMonth();
    else {
      const old = cellOf(before);
      if (old) old.tabIndex = -1;
    }
    const cell = cellOf(day);
    if (!cell) return;
    cell.tabIndex = 0;
    if (focus) cell.focus();
  }

  previous.addEventListener('click', () =>
    setCursor(addMonthsKeepingDate(cursor, -1), false),
  );
  next.addEventListener('click', () =>
    setCursor(addMonthsKeepingDate(cursor, 1), false),
  );
  drawMonth();

  return {
    elements: [
      el('div', { className: 'date-picker-head' }, previous, title, next),
      grid,
    ],
    stops: () => {
      const cell = cellOf(cursor);
      return [previous, next, ...(cell ? [cell] : [])];
    },
    setCursor,
    focusCursor: () => cellOf(cursor)?.focus(),
    key(event) {
      const moved = movedDay(cursor, event.key, event.shiftKey);
      if (moved) setCursor(moved, true);
      else if (event.key === 'Enter' || event.key === ' ') options.pick(cursor);
      else return false;
      event.preventDefault();
      return true;
    },
  };
}
