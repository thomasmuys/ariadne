import type {
  DatabaseRow,
  DateValue,
  PropertyType,
  PropertyValue,
} from '@ariadne/contracts';
import { daysOf, shiftDay } from './dates.ts';
import { valueOf, type Field } from './fields.ts';

/*
 * Rows placed by a date (#910): the days a calendar or timeline shows a row
 * on, and the value a row takes when it is moved to another day, or when
 * one end of its range is dragged. Days are `YYYY-MM-DD`; a time of day on
 * a date stays with it through every move.
 */

/** The first and last day a row covers, the same day for a single date. */
export interface DaySpan {
  start: string;
  end: string;
}

/** Whether a calendar or timeline can place rows by a property of `type`. */
export const canDateBy = (type: PropertyType): boolean =>
  type === 'date' || type === 'createdTime' || type === 'editedTime';

/** Whether rows can be moved in time: only a date property is typed in. */
export const canReschedule = (type: PropertyType): boolean => type === 'date';

/** The date a calendar or timeline goes by when none is picked: a date, or a time. */
export function defaultDateBy(
  properties: readonly { id: string; type: PropertyType }[],
): string | null {
  const dated = properties.filter((p) => canDateBy(p.type));
  return (dated.find((p) => p.type === 'date') ?? dated[0])?.id ?? null;
}

/** The days `row` covers in `property`, or undefined when it has no date. */
export function spanOf(row: DatabaseRow, property: Field): DaySpan | undefined {
  const days = daysOf(valueOf(row, property));
  if (!days) return undefined;
  const [start, end] = days;
  // A range typed backwards still covers its days.
  return start <= end ? { start, end } : { start: end, end: start };
}

/** Whole days from `from` to `to`, negative when `to` comes first. */
export function daysBetween(from: string, to: string): number {
  const time = (day: string) => {
    const [y = 0, m = 1, d = 1] = day.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((time(to) - time(from)) / 864e5);
}

const isDate = (value: PropertyValue | undefined): value is DateValue =>
  typeof value === 'object' && !Array.isArray(value);

/** `stored` (`2026-12-14` or `2026-12-14T09:30`) on `day`, its time kept. */
const onDay = (stored: string | undefined, day: string): string => {
  const time = stored?.split('T')[1];
  return time ? `${day}T${time}` : day;
};

/** A date moved to start on `day`, its length and times of day kept. */
export function movedDate(
  value: PropertyValue | undefined,
  day: string,
): DateValue {
  if (!isDate(value)) return { start: day };
  if (value.end === undefined) return { start: onDay(value.start, day) };
  const length = daysBetween(value.start.slice(0, 10), value.end.slice(0, 10));
  return {
    start: onDay(value.start, day),
    end: onDay(value.end, shiftDay(day, { days: length })),
  };
}

/**
 * A date with one end moved to `day`: the start or the end of its range.
 * An end can't pass the other, so it stops there; a range down to one day
 * without times becomes a single date.
 */
export function resizedDate(
  value: PropertyValue | undefined,
  edge: 'start' | 'end',
  day: string,
): DateValue {
  if (!isDate(value)) return { start: day };
  const start = value.start;
  const end = value.end ?? value.start;
  const next =
    edge === 'start'
      ? { start: onDay(start, min(day, end.slice(0, 10))), end }
      : { start, end: onDay(value.end, max(day, start.slice(0, 10))) };
  if (next.start === next.end) return { start: next.start };
  return next;
}

const min = (a: string, b: string) => (a < b ? a : b);
const max = (a: string, b: string) => (a > b ? a : b);
