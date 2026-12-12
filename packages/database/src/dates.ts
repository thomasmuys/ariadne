import {
  DATE_SPANS,
  RELATIVE_DAYS,
  type DateSpan,
  type PropertyValue,
  type RelativeDay,
} from '@ariadne/contracts';

/*
 * Days as `YYYY-MM-DD` text, local to the computer, which compares in
 * order as text. Filters work by the day: a time on a date is kept for
 * sorting but a day filter matches the whole day.
 */

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const pad = (n: number) => String(n).padStart(2, '0');

/** The local day of an ISO time, such as a row's created time. */
export function localDay(iso: string): string {
  const at = new Date(iso);
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

/** Today on this computer. */
export const today = (now = new Date()): string => localDay(now.toISOString());

/** `day` moved by whole days, months or years; a month end stays in its month. */
export function shiftDay(
  day: string,
  by: { days?: number; months?: number; years?: number },
): string {
  const [y = 0, m = 1, d = 1] = day.split('-').map(Number);
  const months = m - 1 + (by.months ?? 0) + 12 * (by.years ?? 0);
  // Day 0 of the next month is the last of this one: 31 Jan + 1 month is 28 Feb.
  const last = new Date(Date.UTC(y, months + 1, 0)).getUTCDate();
  const at = new Date(Date.UTC(y, months, Math.min(d, last)));
  at.setUTCDate(at.getUTCDate() + (by.days ?? 0));
  return at.toISOString().slice(0, 10);
}

const RELATIVE: Record<RelativeDay, Parameters<typeof shiftDay>[1]> = {
  today: {},
  tomorrow: { days: 1 },
  yesterday: { days: -1 },
  one_week_ago: { days: -7 },
  one_week_from_now: { days: 7 },
  one_month_ago: { months: -1 },
  one_month_from_now: { months: 1 },
};

const isRelative = (text: string): text is RelativeDay =>
  (RELATIVE_DAYS as readonly string[]).includes(text);

export const isDateSpan = (text: unknown): text is DateSpan =>
  typeof text === 'string' && (DATE_SPANS as readonly string[]).includes(text);

/** Whether `day` is a real calendar day. */
const isRealDay = (day: string): boolean =>
  DAY.test(day) && shiftDay(day, {}) === day;

/** The day a filter names (`2026-12-31` or `today`), or undefined if none. */
export function dayNamed(text: string, now: string): string | undefined {
  if (isRelative(text)) return shiftDay(now, RELATIVE[text]);
  return isRealDay(text) ? text : undefined;
}

/** The first and last day of a span counted from today. */
export function spanDays(span: DateSpan, now: string): [string, string] {
  const [way = 'past', unit = 'week'] = span.split('_');
  const sign = way === 'past' ? -1 : 1;
  const by =
    unit === 'week'
      ? { days: 7 * sign }
      : unit === 'month'
        ? { months: sign }
        : { years: sign };
  const other = shiftDay(now, by);
  return sign < 0 ? [other, now] : [now, other];
}

/**
 * The days a value covers: a date's start to its end, or the local day of
 * a time. Undefined for anything else.
 */
export function daysOf(
  value: PropertyValue | undefined,
): [string, string] | undefined {
  if (typeof value === 'string') {
    const day = localDay(value);
    return [day, day];
  }
  if (typeof value !== 'object' || Array.isArray(value)) return undefined;
  const start = value.start.slice(0, 10);
  return [start, (value.end ?? value.start).slice(0, 10)];
}
