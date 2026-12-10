import { z } from 'zod';

// Repeating tasks: a task with a repeat that moves to Done leaves a copy
// behind in To do, due on the next day the repeat names. The host makes the
// copy; the app and agents show the repeat in words through `repeatText`.

/** The days of the week, Monday first, as a repeat names them. */
export const REPEAT_DAYS = [
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
  'sat',
  'sun',
] as const;
export const RepeatDay = z.enum(REPEAT_DAYS);
export type RepeatDay = z.infer<typeof RepeatDay>;

/**
 * Where the next due date is counted from: the due date the task had, or
 * the day it was done.
 */
export const REPEAT_FROM = ['due', 'done'] as const;
export const RepeatFrom = z.enum(REPEAT_FROM);
export type RepeatFrom = z.infer<typeof RepeatFrom>;

/** The kinds of repeat, as the task's Repeat field lists them. */
export const REPEAT_RULES = [
  'daily',
  'weekdays',
  'weekly',
  'monthly',
  'everyDays',
] as const;
export type RepeatRule = (typeof REPEAT_RULES)[number];

/** Most days an "every N days" repeat can wait. */
export const MAX_REPEAT_DAYS = 365;

/** Weekdays without repeats, Monday first. */
const RepeatDaySet = z
  .array(RepeatDay)
  .min(1, 'Pick at least one day.')
  .max(REPEAT_DAYS.length * 2)
  .transform((days) => REPEAT_DAYS.filter((day) => days.includes(day)));

/**
 * How a task repeats: every day, every weekday (Monday to Friday), every
 * week on some days, every month on the same day, or every `days` days.
 */
export const TaskRepeat = z.discriminatedUnion('rule', [
  z.object({ rule: z.literal('daily'), from: RepeatFrom }),
  z.object({ rule: z.literal('weekdays'), from: RepeatFrom }),
  z.object({ rule: z.literal('weekly'), days: RepeatDaySet, from: RepeatFrom }),
  z.object({
    rule: z.literal('monthly'),
    /**
     * The day of the month it falls on, so a month too short for it (the
     * 31st in February) does not move it for good. Left out, the task's
     * due date sets it when the first copy is made.
     */
    day: z.number().int().min(1).max(31).optional(),
    from: RepeatFrom,
  }),
  z.object({
    rule: z.literal('everyDays'),
    days: z.number().int().min(1).max(MAX_REPEAT_DAYS),
    from: RepeatFrom,
  }),
]);
export type TaskRepeat = z.infer<typeof TaskRepeat>;

const DAY_MS = 86_400_000;

/** Noon UTC of `day` (`YYYY-MM-DD`), clear of daylight saving changes. */
function noon(day: string): Date {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, d, 12));
}

const dayOf = (date: Date): string => date.toISOString().slice(0, 10);

/** Monday is 0, Sunday 6. */
const weekdayIndex = (date: Date): number => (date.getUTCDay() + 6) % 7;

/** A calendar day (`2026-12-10`) moved by `days`. */
export function addDays(day: string, days: number): string {
  return dayOf(new Date(noon(day).getTime() + days * DAY_MS));
}

/**
 * Day `anchor` of the month after `day`'s (its own day when left out), or
 * that month's last day when it is shorter.
 */
function nextMonth(day: string, anchor?: number): string {
  const date = noon(day);
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth() + 1;
  const last = new Date(Date.UTC(year, month + 1, 0, 12)).getUTCDate();
  const wanted = anchor ?? date.getUTCDate();
  return dayOf(new Date(Date.UTC(year, month, Math.min(wanted, last), 12)));
}

/** A monthly repeat tied to `day`'s day of the month, unless it has one. */
export function withMonthDay(repeat: TaskRepeat, day: string): TaskRepeat {
  if (repeat.rule !== 'monthly' || repeat.day !== undefined) return repeat;
  return { ...repeat, day: noon(day).getUTCDate() };
}

/** The first day after `day` whose weekday is one of `days` (Monday is 0). */
function nextWeekday(day: string, days: readonly number[]): string {
  for (let ahead = 1; ahead <= 7; ahead += 1) {
    const next = addDays(day, ahead);
    if (days.includes(weekdayIndex(noon(next)))) return next;
  }
  // Only an empty set gets here, which the schema refuses; a week is safe.
  return addDays(day, 7);
}

/** The day after `day` that `repeat` lands on next. */
function step(repeat: TaskRepeat, day: string): string {
  switch (repeat.rule) {
    case 'daily':
      return addDays(day, 1);
    case 'weekdays':
      return nextWeekday(day, [0, 1, 2, 3, 4]);
    case 'weekly':
      return nextWeekday(
        day,
        repeat.days.map((d) => REPEAT_DAYS.indexOf(d)),
      );
    case 'monthly':
      return nextMonth(day, repeat.day);
    case 'everyDays':
      return addDays(day, repeat.days);
  }
}

/** Most steps taken to catch an old due date up with the day it was done. */
const MAX_STEPS = 5_000;

/**
 * The next copy's due date when a task that repeats is done on `doneDay`.
 * Counted from its due date (`from: 'due'`), the copy is due on the first
 * day of the repeat after the day it was done, so a task finished late
 * does not leave a copy that is overdue already; without a due date it
 * counts from the day it was done.
 */
export function nextDueDate(
  repeat: TaskRepeat,
  { dueDate, doneDay }: { dueDate: string | null; doneDay: string },
): string {
  if (repeat.from === 'done' || dueDate === null) return step(repeat, doneDay);
  let next = step(repeat, dueDate);
  // Each step moves at least one day on, so the loop always ends.
  for (let steps = 0; next <= doneDay && steps < MAX_STEPS; steps += 1) {
    next = step(repeat, next);
  }
  // A due date too old to catch up with counts from the day it was done.
  return next > doneDay ? next : step(repeat, doneDay);
}

/** Short day names, as the Repeat field shows them. */
export const REPEAT_DAY_NAMES: Record<RepeatDay, string> = {
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  sat: 'Sat',
  sun: 'Sun',
};

/**
 * A repeat in words, such as `weekly on Mon, Thu` or `every 3 days from
 * when done`.
 */
export function repeatText(repeat: TaskRepeat): string {
  const from = repeat.from === 'done' ? ' from when done' : '';
  switch (repeat.rule) {
    case 'daily':
      return `daily${from}`;
    case 'weekdays':
      return `every weekday${from}`;
    case 'weekly':
      return `weekly on ${repeat.days.map((d) => REPEAT_DAY_NAMES[d]).join(', ')}${from}`;
    case 'monthly':
      return repeat.day === undefined
        ? `monthly${from}`
        : `monthly on day ${repeat.day}${from}`;
    case 'everyDays':
      return repeat.days === 1
        ? `daily${from}`
        : `every ${repeat.days} days${from}`;
  }
}
