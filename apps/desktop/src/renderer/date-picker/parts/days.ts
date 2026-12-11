import { readDay } from '../../task-words/read-task-words.ts';
import { addDays, toTime } from '../../task-calendar.ts';

/** What the words typed in a date picker stand for. */
export type Typed =
  | { kind: 'empty' }
  | { kind: 'day'; day: string }
  | { kind: 'none' }
  | { kind: 'unknown' };

/** Words that clear the date, where it can be cleared. */
const NONE_WORDS = new Set(['none', 'no date', 'no', 'clear', 'never']);

/** Noon on `day` (`YYYY-MM-DD`) in local time, as the day readers expect. */
export function noonOf(day: string): Date {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d, 12);
}

/**
 * Reads what was typed, with the words Add a task understands for a due
 * date (`readDay`), counted from `today`.
 */
export function readTyped(text: string, today: string): Typed {
  const words = text.trim().toLowerCase().replace(/\s+/g, ' ');
  if (words === '') return { kind: 'empty' };
  if (NONE_WORDS.has(words)) return { kind: 'none' };
  const day = readDay(words, noonOf(today));
  return day ? { day, kind: 'day' } : { kind: 'unknown' };
}

/** Whether `value` is a real day written `YYYY-MM-DD`. */
export function isDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  return new Date(toTime(value)).toISOString().slice(0, 10) === value;
}

/** `day` moved by `months`, on the same date or the month's last. */
export function addMonthsKeepingDate(day: string, months: number): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  const first = new Date(Date.UTC(y, m - 1 + months, 1, 12));
  const last = new Date(
    Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0, 12),
  ).getUTCDate();
  first.setUTCDate(Math.min(d, last));
  return first.toISOString().slice(0, 10);
}

/** The Monday of `day`'s week, as the app's calendars start weeks. */
function mondayOf(day: string): string {
  return addDays(day, -((new Date(toTime(day)).getUTCDay() + 6) % 7));
}

/**
 * Where a key moves the day the keys are on in a month grid: arrows by a
 * day or a week, Home and End to the week's ends, Page Up and Page Down by
 * a month (a year with Shift). Undefined for any other key.
 */
export function movedDay(
  day: string,
  key: string,
  shift: boolean,
): string | undefined {
  switch (key) {
    case 'ArrowLeft':
      return addDays(day, -1);
    case 'ArrowRight':
      return addDays(day, 1);
    case 'ArrowUp':
      return addDays(day, -7);
    case 'ArrowDown':
      return addDays(day, 7);
    case 'Home':
      return mondayOf(day);
    case 'End':
      return addDays(mondayOf(day), 6);
    case 'PageUp':
      return addMonthsKeepingDate(day, shift ? -12 : -1);
    case 'PageDown':
      return addMonthsKeepingDate(day, shift ? 12 : 1);
    default:
      return undefined;
  }
}

/** A quick choice above the month: its name and the day it sets. */
export interface QuickDay {
  readonly text: string;
  /** `''` for no date. */
  readonly day: string;
}

/** Today, Tomorrow and Next week (its Monday, as "next week" reads). */
export function quickDays(today: string): QuickDay[] {
  return [
    { text: 'Today', day: today },
    { text: 'Tomorrow', day: addDays(today, 1) },
    { text: 'Next week', day: mondayOf(addDays(today, 7)) },
  ];
}
