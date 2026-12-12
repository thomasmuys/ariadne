import { daysBetween } from '@ariadne/database';
import { el } from '../dom.ts';
import { prependIcon } from '../page-icons/icon-label.ts';
import {
  addDays,
  calendarWeeks,
  DAY_LIMIT,
  dayName,
  inMonth,
  nudgedDate,
  weekdayNames,
  type CalendarMode,
} from '../tasks/task-calendar.ts';
import {
  isPlaced,
  shortDay,
  spanWords,
  type DatedItem,
  type DateLook,
  type DateViewHooks,
  type PlacedItem,
  calendarKey,
} from './dated-item.ts';
import type { ItemDrag } from './item-drag.ts';

/*
 * Items on a month or a week (#910), as the task calendar shows tasks: an
 * item sits on every day it covers, marked where it goes on from the day
 * before or after. A month day shows a few and "+N more", which opens its
 * week. Drag an item to another day, or press Alt and an arrow key on it,
 * to move it by a day or a week; the arrows alone go item to item.
 */

export interface CalendarModel {
  /** Every item shown, in the view's order; undated ones are left out. */
  items: readonly DatedItem[];
  range: CalendarMode;
  /** A day in the month or week shown. */
  anchor: string;
  look: DateLook;
}

export interface DateCalendarOptions {
  /** Starts the ids of the day headings, unique in the window. */
  idPrefix: string;
  hooks: DateViewHooks;
  drag: ItemDrag;
  /**
   * "+N more" on a full day: shows its week, with the keyboard on `focus`,
   * the first item folded away.
   */
  showWeek(day: string, focus: string | undefined): void;
  /** A day's +: adds an item on it, when items can be added. */
  add?: ((day: string) => void) | undefined;
}

/** The items on each of `days`, in the order given. */
export function itemsByDay(
  items: readonly DatedItem[],
  days: readonly string[],
): Map<string, PlacedItem[]> {
  const byDay = new Map<string, PlacedItem[]>(days.map((d) => [d, []]));
  const first = days[0];
  const last = days.at(-1);
  if (!first || !last) return byDay;
  for (const item of items) {
    if (!isPlaced(item) || item.end < first || item.start > last) continue;
    let day = item.start < first ? first : item.start;
    const end = item.end > last ? last : item.end;
    for (; day <= end; day = addDays(day, 1)) byDay.get(day)?.push(item);
  }
  return byDay;
}

export class DateCalendar {
  readonly element = el('div', { className: 'calendar-grid db-calendar-grid' });
  #options: DateCalendarOptions;
  #model: CalendarModel | undefined;
  #byDay = new Map<string, PlacedItem[]>();
  #days: string[] = [];

  constructor(options: DateCalendarOptions) {
    this.#options = options;
  }

  draw(model: CalendarModel): void {
    this.#model = model;
    this.#days = calendarWeeks(model.anchor, model.range).flat();
    this.#byDay = itemsByDay(model.items, this.#days);
    this.element.dataset.mode = model.range;
    const names = el('div', { className: 'calendar-weekdays' });
    names.setAttribute('aria-hidden', 'true');
    names.append(...weekdayNames().map((n) => el('span', { textContent: n })));
    this.element.replaceChildren(
      names,
      ...this.#days.map((day) => this.#dayCell(day, model)),
    );
  }

  /** The item or button with focus key `key`, if it is drawn. */
  reveal(key: string): HTMLElement | undefined {
    for (const found of this.element.querySelectorAll<HTMLElement>(
      '[data-focus-key]',
    )) {
      if (found.dataset.focusKey === key) return found;
    }
    return undefined;
  }

  /**
   * Where an arrow key goes from `item` on `day`: Up and Down in the day,
   * Left and Right to the next day with items.
   */
  #arrowTo(item: PlacedItem, day: string, key: string): string | undefined {
    const list = this.#byDay.get(day) ?? [];
    const at = list.indexOf(item);
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      const next = list[at + (key === 'ArrowUp' ? -1 : 1)];
      return next && calendarKey(day, next.id);
    }
    const days = this.#days;
    const step = key === 'ArrowLeft' ? -1 : 1;
    for (
      let i = days.indexOf(day) + step;
      i >= 0 && i < days.length;
      i += step
    ) {
      const other = days[i] ?? '';
      const first = this.#byDay.get(other)?.[0];
      if (first) return calendarKey(other, first.id);
    }
    return undefined;
  }

  #keydown(item: PlacedItem, day: string, event: KeyboardEvent): void {
    if (event.ctrlKey || event.metaKey) return;
    const { hooks } = this.#options;
    const arrow = event.key.startsWith('Arrow');
    if (arrow && event.altKey && !event.shiftKey) {
      const to = nudgedDate(item.start, event.key);
      if (to && this.#model?.look.movable) hooks.move(item.id, to, true);
      event.preventDefault();
    } else if (arrow && !event.altKey && !event.shiftKey) {
      const key = this.#arrowTo(item, day, event.key);
      if (key) this.reveal(key)?.focus();
      event.preventDefault();
    } else if (hooks.key(item.id, event)) event.preventDefault();
  }

  #itemElement(item: PlacedItem, day: string, look: DateLook): HTMLLIElement {
    const { hooks, drag } = this.#options;
    const open = el('button', {
      type: 'button',
      className: 'db-date-open',
      title: `${item.title} (${spanWords(item, shortDay)})`,
    });
    open.dataset.focusKey = calendarKey(day, item.id);
    open.append(
      el('span', { className: 'db-date-title', textContent: item.title }),
    );
    prependIcon(open, item.icon);
    if (item.start !== item.end) {
      const words = `, ${spanWords(item, dayName)}`;
      open.append(el('span', { className: 'visually-hidden' }, words));
    }
    open.setAttribute('aria-describedby', look.hint);
    open.addEventListener('click', () => hooks.open(item.id));
    open.addEventListener('keydown', (event) =>
      this.#keydown(item, day, event),
    );
    if (look.movable) {
      open.setAttribute(
        'aria-keyshortcuts',
        'Alt+ArrowLeft Alt+ArrowRight Alt+ArrowUp Alt+ArrowDown',
      );
      drag.draggable(open, { id: item.id, from: day });
    }
    const row = el('li', { className: 'db-date-item' }, open);
    row.dataset.id = item.id;
    if (item.start < day) row.dataset.before = '';
    if (item.end > day) row.dataset.after = '';
    return row;
  }

  #moreButton(day: string, rest: number, first: PlacedItem | undefined) {
    const more = el('button', {
      type: 'button',
      className: 'quiet small calendar-more',
      textContent: `+${rest} more`,
    });
    more.dataset.focusKey = `cal-more|${day}`;
    more.setAttribute('aria-label', `${rest} more on ${dayName(day)}`);
    more.addEventListener('click', () =>
      this.#options.showWeek(day, first && calendarKey(day, first.id)),
    );
    return more;
  }

  /** A day's heading: its number, its name for screen readers, and +. */
  #heading(day: string, look: DateLook): HTMLElement {
    const { idPrefix, add } = this.#options;
    const isToday = day === look.today;
    const number = el('span', { textContent: String(Number(day.slice(8))) });
    number.setAttribute('aria-hidden', 'true');
    const name = `${dayName(day)}${isToday ? ', today' : ''}`;
    const heading = el(
      'h3',
      { id: `${idPrefix}-${day}` },
      number,
      el('span', { className: 'visually-hidden', textContent: name }),
    );
    if (add && look.movable) {
      // The day's + takes no tab stop: Ctrl+K's New row on this day does.
      const plus = el('button', {
        type: 'button',
        className: 'quiet small db-day-add',
        textContent: '+',
        tabIndex: -1,
        title: `New row on ${dayName(day)}`,
      });
      plus.setAttribute('aria-label', `New row on ${dayName(day)}`);
      plus.addEventListener('click', () => add(day));
      heading.append(plus);
    }
    return heading;
  }

  #dayCell(day: string, model: CalendarModel): HTMLElement {
    const { look } = model;
    // A group, not a section: a month of regions floods landmark navigation.
    const cell = el('div', { className: 'calendar-day' });
    cell.setAttribute('role', 'group');
    cell.dataset.day = day;
    if (model.range === 'month' && !inMonth(day, model.anchor)) {
      cell.dataset.outside = '';
    }
    if (day === look.today) cell.dataset.today = '';
    const heading = this.#heading(day, look);
    cell.setAttribute('aria-labelledby', heading.id);
    const items = this.#byDay.get(day) ?? [];
    const folded = model.range === 'month' && items.length > DAY_LIMIT;
    const shown = folded ? items.slice(0, DAY_LIMIT - 1) : items;
    const list = el(
      'ul',
      {},
      ...shown.map((item) => this.#itemElement(item, day, look)),
    );
    cell.append(heading, list);
    if (folded) {
      const rest = items.length - shown.length;
      cell.append(this.#moreButton(day, rest, items[shown.length]));
    }
    if (look.movable) this.#takeDrops(cell, day, model);
    return cell;
  }

  /** Makes `cell` take items dropped on `day`; a range keeps its length. */
  #takeDrops(cell: HTMLElement, day: string, model: CalendarModel): void {
    this.#options.drag.accept(cell, (dragged) => {
      const start = model.items.find((i) => i.id === dragged.id)?.start;
      const to =
        dragged.from !== null && start
          ? addDays(start, daysBetween(dragged.from, day))
          : day;
      this.#options.hooks.move(dragged.id, to, false);
    });
  }
}
