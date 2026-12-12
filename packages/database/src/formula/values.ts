import { dateValueText, DayOrTime, type DateValue } from '@ariadne/contracts';
import { localDay } from '../dates.ts';

/*
 * What a formula works with while it runs (#913): numbers, words, ticks
 * and dates, or nothing (null) where a property is empty. Dates are local
 * days or day and time (`2026-12-31`, `2026-12-31T14:30`), like a date
 * property's values, and their sums are done on the calendar, not in
 * milliseconds, so a day stays a day whatever the time zone.
 */

/** The types a formula's parts and its result can have. */
export type FormulaType = 'number' | 'text' | 'checkbox' | 'date';

export type FormulaValue = number | string | boolean | DateValue | null;

/** The units date sums count in. */
export const DATE_UNITS = [
  'years',
  'months',
  'weeks',
  'days',
  'hours',
  'minutes',
] as const;
export type DateUnit = (typeof DATE_UNITS)[number];

/** Most characters a text may grow to while a formula runs. */
const MAX_WORKING_TEXT = 10_000;

export const isDate = (value: FormulaValue): value is DateValue =>
  typeof value === 'object' && value !== null;

/** `text` cut to what a formula may hold while it runs. */
export const bounded = (text: string): string =>
  text.length <= MAX_WORKING_TEXT ? text : text.slice(0, MAX_WORKING_TEXT);

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** A moment on the calendar, read without a time zone. */
interface Moment {
  /** Minutes since 1970-01-01 00:00 on the calendar. */
  minutes: number;
  /** Whether it has a time, or is a whole day. */
  timed: boolean;
}

function momentOf(at: string): Moment {
  const [day = '', time] = at.split('T');
  const [y = 1970, m = 1, d = 1] = day.split('-').map(Number);
  const [h = 0, min = 0] = (time ?? '').split(':').map(Number);
  // setUTCFullYear, since Date.UTC reads the years 0 to 99 as 1900 to 1999.
  const moment = new Date(0);
  moment.setUTCFullYear(y, m - 1, d);
  moment.setUTCHours(h, min, 0, 0);
  return {
    minutes: moment.getTime() / 60_000,
    timed: time !== undefined,
  };
}

function textOf(minutes: number, timed: boolean): string | null {
  const at = new Date(minutes * 60_000);
  const year = at.getUTCFullYear();
  if (!Number.isFinite(minutes) || year < 0 || year > 9999) return null;
  const day = `${pad(year, 4)}-${pad(at.getUTCMonth() + 1)}-${pad(at.getUTCDate())}`;
  return timed
    ? `${day}T${pad(at.getUTCHours())}:${pad(at.getUTCMinutes())}`
    : day;
}

/** `at` moved by `amount` units; null when it leaves the years 0 to 9999. */
function shift(at: string, amount: number, unit: DateUnit): string | null {
  const { minutes, timed } = momentOf(at);
  const whole = Math.trunc(amount);
  if (unit === 'years' || unit === 'months') {
    const months = unit === 'years' ? whole * 12 : whole;
    const start = new Date(minutes * 60_000);
    const y = start.getUTCFullYear();
    const m = start.getUTCMonth() + months;
    // A month end stays in its month: 31 Jan + 1 month is 28 Feb.
    const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
    const moved = Date.UTC(
      y,
      m,
      Math.min(start.getUTCDate(), last),
      start.getUTCHours(),
      start.getUTCMinutes(),
    );
    return textOf(moved / 60_000, timed);
  }
  const per = { weeks: 10_080, days: 1_440, hours: 60, minutes: 1 }[unit];
  const timedNow = timed || unit === 'hours' || unit === 'minutes';
  return textOf(minutes + whole * per, timedNow);
}

/** `date` moved by `amount` units, both ends; null when out of range. */
export function addToDate(
  date: DateValue,
  amount: number,
  unit: DateUnit,
): DateValue | null {
  const start = shift(date.start, amount, unit);
  if (start === null) return null;
  if (date.end === undefined) return { start };
  const end = shift(date.end, amount, unit);
  if (end === null) return null;
  // A day range moved by hours gets a time at both ends.
  return start.includes('T') === end.includes('T')
    ? { start, end }
    : { start: withTime(start), end: withTime(end) };
}

const withTime = (at: string) => (at.includes('T') ? at : `${at}T00:00`);

/** Whole `unit`s from `b` to `a` (a − b), counted toward zero. */
export function unitsBetween(a: string, b: string, unit: DateUnit): number {
  const from = momentOf(b).minutes;
  const to = momentOf(a).minutes;
  if (unit === 'years' || unit === 'months') {
    const start = new Date(from * 60_000);
    const end = new Date(to * 60_000);
    let months =
      (end.getUTCFullYear() - start.getUTCFullYear()) * 12 +
      end.getUTCMonth() -
      start.getUTCMonth();
    // A month counts only once its day and time come round.
    const rest = (date: Date) =>
      date.getUTCDate() * 1_440 +
      date.getUTCHours() * 60 +
      date.getUTCMinutes();
    if (months > 0 && rest(end) < rest(start)) months -= 1;
    if (months < 0 && rest(end) > rest(start)) months += 1;
    return unit === 'years' ? Math.trunc(months / 12) : months;
  }
  const per = { weeks: 10_080, days: 1_440, hours: 60, minutes: 1 }[unit];
  return Math.trunc((to - from) / per);
}

/** A date's parts as the calendar has them: year, month 1–12 and so on. */
export function partOf(
  at: string,
  part: 'year' | 'month' | 'day' | 'weekday' | 'hour' | 'minute',
): number {
  const date = new Date(momentOf(at).minutes * 60_000);
  switch (part) {
    case 'year':
      return date.getUTCFullYear();
    case 'month':
      return date.getUTCMonth() + 1;
    case 'day':
      return date.getUTCDate();
    case 'weekday':
      // Monday is 1, Sunday 7.
      return ((date.getUTCDay() + 6) % 7) + 1;
    case 'hour':
      return date.getUTCHours();
    case 'minute':
      return date.getUTCMinutes();
  }
}

/** A local moment (`2026-12-31T14:30`) for an ISO time such as now. */
export function localMoment(iso: string): string {
  const at = new Date(iso);
  return `${localDay(iso)}T${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** `text` as a date when it is one (`2026-12-31`, with `T14:30`). */
export function dateFrom(text: string): DateValue | null {
  const trimmed = text.trim().replace(' ', 'T');
  if (!DayOrTime.safeParse(trimmed).success) return null;
  // Only real days: 2026-02-30 is not one.
  return shift(trimmed, 0, 'days') === trimmed ? { start: trimmed } : null;
}

/** Two dates as a range from the first to the second, in order. */
export function rangeOf(a: DateValue, b: DateValue): DateValue {
  let start = a.start;
  let end = b.end ?? b.start;
  if (start.includes('T') !== end.includes('T')) {
    start = withTime(start);
    end = withTime(end);
  }
  return end < start ? { start: end, end: start } : { start, end };
}

/** A number as a formula writes it: up to ten places, no trailing zeros. */
function numberText(value: number): string {
  if (Number.isInteger(value)) return String(value);
  return String(Number(value.toFixed(10)));
}

/** Any value in words, as format() and joining text give it. */
export function asText(value: FormulaValue): string {
  if (value === null) return '';
  if (typeof value === 'number') return numberText(value);
  if (typeof value === 'boolean') return value ? 'true' : 'false';
  if (typeof value === 'string') return value;
  return dateValueText(value);
}

/** Whether two values are the same: dates by their start and end. */
export function same(a: FormulaValue, b: FormulaValue): boolean {
  if (isDate(a) && isDate(b)) {
    return a.start === b.start && (a.end ?? '') === (b.end ?? '');
  }
  return a === b;
}

/** -1, 0 or 1 as `a` comes before, with or after `b` (same types). */
export function compare(a: FormulaValue, b: FormulaValue): number {
  const left = isDate(a) ? a.start : a;
  const right = isDate(b) ? b.start : b;
  if (typeof left === 'string' && typeof right === 'string') {
    if (isDate(a)) return left < right ? -1 : left > right ? 1 : 0;
    return left.localeCompare(right);
  }
  return Number(left) < Number(right)
    ? -1
    : Number(left) > Number(right)
      ? 1
      : 0;
}
