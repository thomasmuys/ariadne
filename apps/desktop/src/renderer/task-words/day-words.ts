/**
 * Words for days, shared by task words ("due Friday") and search filters
 * ("after:Friday"): the names of weekdays and months, and the local days
 * they and ISO dates stand for. Days are taken at noon, clear of DST
 * changes.
 */

export const WEEKDAYS: Record<string, number> = {
  sunday: 0,
  monday: 1,
  mon: 1,
  tuesday: 2,
  tue: 2,
  tues: 2,
  wednesday: 3,
  thursday: 4,
  thu: 4,
  thur: 4,
  thurs: 4,
  friday: 5,
  fri: 5,
  saturday: 6,
};

/** Short weekdays that are also words ("sun cream"): read only after a lead. */
export const LED_WEEKDAYS: Record<string, number> = { sun: 0, wed: 3, sat: 6 };

export const MONTHS: Record<string, number> = {
  january: 0,
  jan: 0,
  february: 1,
  feb: 1,
  march: 2,
  mar: 2,
  april: 3,
  apr: 3,
  may: 4,
  june: 5,
  jun: 5,
  july: 6,
  jul: 6,
  august: 7,
  aug: 7,
  september: 8,
  sep: 8,
  sept: 8,
  october: 9,
  oct: 9,
  november: 10,
  nov: 10,
  december: 11,
  dec: 11,
};

/** Noon on the day `days` after `day`, in local time, clear of DST changes. */
export function dayAfter(day: Date, days: number): Date {
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + days, 12);
}

/** The local day for `year`, `month` (0-11), `date`, or undefined if none. */
export function calendarDay(year: number, month: number, date: number) {
  const day = new Date(year, month, date, 12);
  return day.getMonth() === month && day.getDate() === date ? day : undefined;
}

/** A day of the month, such as `14` or `14th`. */
export const dayOfMonth = (key: string | undefined) =>
  key && /^\d{1,2}(?:st|nd|rd|th)?$/.test(key) ? parseInt(key, 10) : undefined;

/** A year from 2000 to 2199. */
export const yearOf = (key: string | undefined) =>
  key && /^\d{4}$/.test(key) && +key >= 2000 && +key < 2200 ? +key : undefined;

/** A day written `2026-12-14`. */
export function isoDay(key: string): Date | undefined {
  const parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  return parts
    ? calendarDay(+parts[1]!, +parts[2]! - 1, +parts[3]!)
    : undefined;
}
