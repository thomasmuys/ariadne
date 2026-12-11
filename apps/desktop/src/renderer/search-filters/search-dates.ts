import {
  calendarDay,
  dayAfter,
  dayOfMonth,
  isoDay,
  LED_WEEKDAYS,
  MONTHS,
  WEEKDAYS,
  yearOf,
} from '../task-words/day-words.ts';

/** A day read from the words after `after:` or `before:`. */
export interface ReadDay {
  /** The local day, at noon. */
  day: Date;
  /** How many words it took. */
  count: number;
  /** A further word could still change it: `14 dec` may get a year. */
  open: boolean;
}

const read = (day: Date | undefined, count: number, open = false) =>
  day && { day, count, open };

/** The latest `weekday` (0 is Sunday) up to and including `today`. */
const lastWeekday = (weekday: number, today: Date) =>
  dayAfter(today, -((today.getDay() - weekday + 7) % 7));

/** Monday of the week `today` is in. */
const mondayOf = (today: Date) => lastWeekday(1, today);

/**
 * today, yesterday, tomorrow, a weekday (the latest one, today included:
 * searches look back).
 */
function namedDay(key: string, today: Date): Date | undefined {
  if (key === 'today') return today;
  if (key === 'yesterday') return dayAfter(today, -1);
  if (key === 'tomorrow') return dayAfter(today, 1);
  const weekday = WEEKDAYS[key] ?? LED_WEEKDAYS[key];
  return weekday === undefined ? undefined : lastWeekday(weekday, today);
}

/** this or last week, month or year; next week or month, as tasks read it. */
function periodStart(
  which: string,
  period: string,
  today: Date,
): Date | undefined {
  const step = { this: 0, last: -1, next: 1 }[which];
  if (step === undefined) return undefined;
  if (period === 'week') return dayAfter(mondayOf(today), step * 7);
  if (period === 'month') {
    return new Date(today.getFullYear(), today.getMonth() + step, 1, 12);
  }
  if (period === 'year' && step <= 0) {
    return new Date(today.getFullYear() + step, 0, 1, 12);
  }
  return undefined;
}

/** How many days a unit word or letter stands for. */
function unitDays(unit: string): number | undefined {
  if (/^(d|days?)$/.test(unit)) return 1;
  if (/^(w|weeks?)$/.test(unit)) return 7;
  return undefined;
}

/** A count from 1 to 999, or 0 for anything else. */
const countOf = (key: string) => (/^\d{1,3}$/.test(key) ? Number(key) : 0);

/** `3d` and `2w`: that many days or weeks ago. */
function shortCount(key: string, today: Date): ReadDay | undefined {
  const [, count = '', unit = ''] = /^(\d{1,3})([dw])$/.exec(key) ?? [];
  const days = unitDays(unit);
  return days !== undefined && countOf(count) > 0
    ? read(dayAfter(today, -countOf(count) * days), 1)
    : undefined;
}

/** `3 days ago`, `2 weeks ago`, and `in 3 days` as task words take it. */
function counted(keys: readonly string[], today: Date): ReadDay | undefined {
  const [first = '', second = '', third = ''] = keys;
  const ago = unitDays(second);
  if (countOf(first) > 0 && ago !== undefined && third === 'ago') {
    return read(dayAfter(today, -countOf(first) * ago), 3);
  }
  const ahead = unitDays(third);
  if (first === 'in' && countOf(second) > 0 && ahead !== undefined) {
    return read(dayAfter(today, countOf(second) * ahead), 3);
  }
  return shortCount(first, today);
}

/**
 * `14 dec`, `dec 14`, `14 December 2025`, `december 2025`. Without a
 * year, the latest such day up to today.
 */
function monthDay(keys: readonly string[], today: Date): ReadDay | undefined {
  const [first = '', second = '', third] = keys;
  const monthFirst = MONTHS[first];
  const year = yearOf(second);
  if (monthFirst !== undefined && year !== undefined) {
    return read(calendarDay(year, monthFirst, 1), 2);
  }
  const month = MONTHS[second] ?? monthFirst;
  const date =
    MONTHS[second] === undefined ? dayOfMonth(second) : dayOfMonth(first);
  if (month === undefined || date === undefined) return undefined;
  const given = yearOf(third);
  if (given !== undefined) return read(calendarDay(given, month, date), 3);
  // 29 Feb can be up to eight years back; every other day within one.
  for (let back = 0; back <= 8; back += 1) {
    const day = calendarDay(today.getFullYear() - back, month, date);
    if (day && day.getTime() <= today.getTime()) {
      // A year may still be on its way: nothing yet, or `2` of `2024`.
      return read(day, 2, third === undefined || /^\d{1,3}$/.test(third));
    }
  }
  return undefined;
}

/**
 * Reads the day that the words `keys` (lower case) start with, the way
 * task words read due dates, but looking back: `Friday` is the latest
 * Friday and `14 dec` the latest 14 December. Also `yesterday`, `last
 * week`, `this month`, `3 days ago` and `2w`. Undefined when they don't
 * start with a day. Reads at most three words.
 */
export function readSearchDay(
  keys: readonly string[],
  now: Date,
): ReadDay | undefined {
  const today = dayAfter(now, 0);
  const [first = '', second = ''] = keys;
  return (
    read(namedDay(first, today) ?? isoDay(first), 1) ??
    read(periodStart(first, second, today), 2) ??
    counted(keys.slice(0, 3), today) ??
    monthDay(keys.slice(0, 3), today)
  );
}
