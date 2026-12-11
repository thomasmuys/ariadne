import { weekOf } from '@ariadne/contracts';
import { isTextField } from '../dom.ts';
import {
  addDays,
  calendarTitle,
  calendarWeeks,
  dayName,
  shiftAnchor,
} from '../task-calendar.ts';

/** How much the Calendar view shows at once. */
export const CALENDAR_RANGES = ['day', 'week', 'month'] as const;
export type CalendarRange = (typeof CALENDAR_RANGES)[number];
export const CALENDAR_RANGE_LABELS: Record<CalendarRange, string> = {
  day: 'Day',
  week: 'Week',
  month: 'Month',
};

/** Where the range the user picked last is kept, across restarts. */
export const CALENDAR_RANGE_KEY = 'ariadne.calendar.range';

/** The stored range, or a week when there is none. */
export function parseCalendarRange(stored: string | null): CalendarRange {
  return stored === 'day' || stored === 'month' ? stored : 'week';
}

/**
 * The days the view shows for `anchor`: that day, its week from Monday, or
 * every week that touches its month.
 */
export function rangeDays(anchor: string, range: CalendarRange): string[] {
  if (range === 'day') return [anchor];
  return calendarWeeks(anchor, range).flat();
}

/** The next (`delta` 1) or previous (-1) day, week or month. */
export function shiftRange(
  anchor: string,
  range: CalendarRange,
  delta: number,
): string {
  if (range === 'day') return addDays(anchor, delta);
  // A month keeps the day, so going back and forth comes back to it.
  if (range === 'month') {
    const first = shiftAnchor(anchor, 'month', delta);
    const day = Number(anchor.slice(8));
    const last = Number(addDays(shiftAnchor(first, 'month', 1), -1).slice(8));
    return `${first.slice(0, 8)}${String(Math.min(day, last)).padStart(2, '0')}`;
  }
  return shiftAnchor(anchor, 'week', delta);
}

/** What the view's heading says: a day, a week or a month. */
export function rangeTitle(anchor: string, range: CalendarRange): string {
  return range === 'day' ? dayName(anchor) : calendarTitle(anchor, range);
}

/** True when `day` is among the days `anchor` and `range` show. */
export function inRange(
  day: string,
  anchor: string,
  range: CalendarRange,
): boolean {
  if (range === 'day') return day === anchor;
  if (range === 'week') {
    const { start, end } = weekOf(anchor);
    return day >= start && day <= end;
  }
  return day.slice(0, 7) === anchor.slice(0, 7);
}

/** A field that takes typed keys: not a checkbox or a radio button. */
function typesText(target: HTMLElement | null): boolean {
  if (target?.isContentEditable) return true;
  if (!isTextField(target)) return false;
  return !(
    target instanceof HTMLInputElement &&
    (target.type === 'checkbox' || target.type === 'radio')
  );
}

/** What a key does in the Calendar view. */
export type CalendarKeyAct = 'today' | 'previous' | 'next' | CalendarRange;

/** The keys the view takes, as the Ctrl+/ sheet and the guide list them. */
export const CALENDAR_KEYS: Readonly<Record<string, CalendarKeyAct>> = {
  t: 'today',
  ArrowLeft: 'previous',
  ArrowRight: 'next',
  d: 'day',
  w: 'week',
  m: 'month',
};

/**
 * What a key press in the view does, or undefined. Keys typed in a field
 * or a menu, or held with Ctrl, Alt or Cmd, are left alone.
 */
export function calendarKeyAct(
  event: KeyboardEvent,
): CalendarKeyAct | undefined {
  if (
    event.ctrlKey ||
    event.altKey ||
    event.metaKey ||
    event.shiftKey ||
    event.defaultPrevented
  ) {
    return undefined;
  }
  const target = event.target as HTMLElement | null;
  if (typesText(target)) return undefined;
  // A picker or a menu uses the arrows itself; a dialog's keys are its own.
  if (
    target?.closest(
      '[role="menu"], [role="listbox"], [role="dialog"], dialog, [aria-expanded="true"]',
    )
  ) {
    return undefined;
  }
  const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
  return Object.hasOwn(CALENDAR_KEYS, key) ? CALENDAR_KEYS[key] : undefined;
}
