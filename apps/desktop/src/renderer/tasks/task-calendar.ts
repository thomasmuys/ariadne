import { weekOf, type Task } from '@ariadne/contracts';

/** The calendar shows a whole month, or one week with room for every task. */
export const CALENDAR_MODES = ['month', 'week'] as const;
export type CalendarMode = (typeof CALENDAR_MODES)[number];
export const CALENDAR_MODE_LABELS: Record<CalendarMode, string> = {
  month: 'Month',
  week: 'Week',
};
export const CALENDAR_KEY = 'ariadne.tasks.calendar';

/** What a task on a calendar says about moving it, to screen readers too. */
export const TASK_MOVE_HINT =
  'Drag a task to another day, or press Alt and an arrow key on it to move it by a day or a week.';

/** Rows a day of a month has; past that, the last one says "+N more". */
export const DAY_LIMIT = 3;

export function parseCalendarMode(stored: string | null): CalendarMode {
  return stored === 'week' ? 'week' : 'month';
}

/** Days as `YYYY-MM-DD`, worked out at noon UTC, clear of daylight saving. */
export function toTime(day: string): number {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number];
  return Date.UTC(y, m - 1, d, 12);
}

/** `day` moved by `days`. */
export function addDays(day: string, days: number): string {
  return new Date(toTime(day) + days * 86_400_000).toISOString().slice(0, 10);
}

/** The first day of the month `months` after the one holding `day`. */
export function addMonths(day: string, months: number): string {
  const date = new Date(toTime(day));
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + months);
  return date.toISOString().slice(0, 10);
}

/** The next month or week (`delta` 1) or the one before (-1). */
export function shiftAnchor(
  anchor: string,
  mode: CalendarMode,
  delta: number,
): string {
  return mode === 'month'
    ? addMonths(anchor, delta)
    : addDays(anchor, 7 * delta);
}

/**
 * The weeks the calendar shows, Monday first: every week that touches the
 * month holding `anchor`, or only the week holding it.
 */
export function calendarWeeks(anchor: string, mode: CalendarMode): string[][] {
  const weekDays = (monday: string) =>
    Array.from({ length: 7 }, (_, i) => addDays(monday, i));
  if (mode === 'week') return [weekDays(weekOf(anchor).start)];
  const first = addMonths(anchor, 0);
  const last = addDays(addMonths(anchor, 1), -1);
  const weeks: string[][] = [];
  for (
    let monday = weekOf(first).start;
    monday <= last;
    monday = addDays(monday, 7)
  ) {
    weeks.push(weekDays(monday));
  }
  return weeks;
}

/** True when `day` is in the same month as `anchor`. */
export function inMonth(day: string, anchor: string): boolean {
  return day.slice(0, 7) === anchor.slice(0, 7);
}

/** What the calendar shows: "December 2026", or "7 – 13 December 2026". */
export function calendarTitle(anchor: string, mode: CalendarMode): string {
  const format = (day: string, options: Intl.DateTimeFormatOptions) =>
    new Date(toTime(day)).toLocaleDateString(undefined, {
      ...options,
      timeZone: 'UTC',
    });
  if (mode === 'month') {
    return format(anchor, { month: 'long', year: 'numeric' });
  }
  const { start, end } = weekOf(anchor);
  return `${format(start, { day: 'numeric', month: 'long' })} – ${format(end, {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  })}`;
}

/** A day for people: "Friday 18 December 2026". */
export function dayName(day: string): string {
  return new Date(toTime(day)).toLocaleDateString(undefined, {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** Short weekday names, Monday first. */
export function weekdayNames(): string[] {
  // 2026-12-07 is a Monday.
  return Array.from({ length: 7 }, (_, i) =>
    new Date(toTime(addDays('2026-12-07', i))).toLocaleDateString(undefined, {
      weekday: 'short',
      timeZone: 'UTC',
    }),
  );
}

/**
 * Tasks by the day they are due, in the order given, and the tasks with no
 * date. `due` gives a task's date, so a change still on its way shows.
 */
export function byDueDate(
  tasks: readonly Task[],
  due: (task: Task) => string | null,
): { days: Map<string, Task[]>; undated: Task[] } {
  const days = new Map<string, Task[]>();
  const undated: Task[] = [];
  for (const task of tasks) {
    const day = due(task);
    if (day === null) {
      undated.push(task);
      continue;
    }
    const list = days.get(day);
    if (list) list.push(task);
    else days.set(day, [task]);
  }
  return { days, undated };
}

/** The date a key moves a task to: Alt+Left/Right a day, Up/Down a week. */
export function nudgedDate(due: string, key: string): string | undefined {
  const days: Record<string, number> = {
    ArrowLeft: -1,
    ArrowRight: 1,
    ArrowUp: -7,
    ArrowDown: 7,
  };
  const delta = days[key];
  return delta === undefined ? undefined : addDays(due, delta);
}
