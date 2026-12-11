import { addDays, type Task, type Upcoming } from '@ariadne/contracts';
import type { DayEvent } from '../calendars/day-events.ts';

/** Which part of Upcoming a row sits in. */
export type UpcomingPart = 'overdue' | 'day' | 'later';

/** A heading: Overdue, a day, or a week under Later. */
export interface HeadRow {
  kind: 'head';
  key: string;
  part: UpcomingPart;
  /** 2 for Overdue, each day and Later; 3 for a week under Later. */
  level: 2 | 3;
  /** The day, or the week's first day shown; Overdue has none. */
  day: string | undefined;
  title: string;
  /** The date beside a day's name, or how many tasks a part holds. */
  detail: string;
  /** Where a task dropped on it goes; Overdue takes none. */
  dropDay: string | undefined;
}

/** A read-only event from the user's calendars, on one of the seven days. */
export interface EventRow {
  kind: 'event';
  key: string;
  shown: DayEvent;
  dropDay: string;
}

/** A task: on its day, overdue, or in a week under Later. */
export interface TaskRow {
  kind: 'task';
  key: string;
  part: UpcomingPart;
  task: Task;
  /** Where a task dropped on this one goes: this one's day. */
  dropDay: string | undefined;
}

/** The line a day with nothing on it shows, so it still takes a drop. */
export interface EmptyRow {
  kind: 'empty';
  key: string;
  dropDay: string;
}

export type UpcomingRow = HeadRow | EventRow | TaskRow | EmptyRow;

/** The focus key of a task's row, which a redraw finds again. */
export const taskRowKey = (id: string) => `upcoming:${id}`;

/** Noon UTC, clear of daylight saving, for naming a calendar day. */
const noon = (day: string) => new Date(`${day}T12:00:00Z`);

const weekday = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  timeZone: 'UTC',
});
const shortDate = new Intl.DateTimeFormat(undefined, {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

/** "Today", "Tomorrow", then the weekday: "Sunday". */
export function dayTitle(day: string, today: string): string {
  if (day === today) return 'Today';
  if (day === addDays(today, 1)) return 'Tomorrow';
  return weekday.format(noon(day));
}

/** The days from `first` to `last`: "21 – 27 Dec". */
export function rangeTitle(first: string, last: string): string {
  return shortDate.formatRange(noon(first), noon(last));
}

/** "3 tasks", "1 task". */
export function taskCount(count: number): string {
  return count === 1 ? '1 task' : `${count} tasks`;
}

/**
 * Every row Upcoming shows, top to bottom: Overdue when anything is, the
 * seven days with their events and tasks, then Later by week.
 */
export function upcomingRows(
  groups: Upcoming<Task>,
  events: ReadonlyMap<string, readonly DayEvent[]>,
  today: string,
): UpcomingRow[] {
  const rows: UpcomingRow[] = [];
  const taskRows = (
    tasks: readonly Task[],
    part: UpcomingPart,
    dropDay?: string,
  ) => {
    for (const task of tasks)
      rows.push({
        kind: 'task',
        key: taskRowKey(task.id),
        part,
        task,
        dropDay: part === 'later' ? (task.dueDate ?? undefined) : dropDay,
      });
  };
  if (groups.overdue.length > 0) {
    rows.push({
      kind: 'head',
      key: 'head:overdue',
      part: 'overdue',
      level: 2,
      day: undefined,
      title: 'Overdue',
      detail: taskCount(groups.overdue.length),
      dropDay: undefined,
    });
    taskRows(groups.overdue, 'overdue');
  }
  for (const { day, tasks } of groups.days) {
    rows.push({
      kind: 'head',
      key: `head:${day}`,
      part: 'day',
      level: 2,
      day,
      title: dayTitle(day, today),
      detail: shortDate.format(noon(day)),
      dropDay: day,
    });
    const dayEvents = events.get(day) ?? [];
    for (const shown of dayEvents)
      rows.push({
        kind: 'event',
        key: `event:${day}:${shown.event.calendarId}:${shown.event.id}`,
        shown,
        dropDay: day,
      });
    taskRows(tasks, 'day', day);
    if (tasks.length === 0 && dayEvents.length === 0)
      rows.push({ kind: 'empty', key: `empty:${day}`, dropDay: day });
  }
  if (groups.later.length > 0)
    rows.push({
      kind: 'head',
      key: 'head:later',
      part: 'later',
      level: 2,
      day: undefined,
      title: 'Later',
      detail: taskCount(groups.later.reduce((n, w) => n + w.tasks.length, 0)),
      dropDay: undefined,
    });
  // The first week may start inside the seven days: it shows from the day after.
  const firstLater = addDays(groups.days.at(-1)?.day ?? today, 1);
  for (const { day, tasks } of groups.later) {
    const from = day < firstLater ? firstLater : day;
    rows.push({
      kind: 'head',
      key: `head:week:${day}`,
      part: 'later',
      level: 3,
      day: from,
      title: rangeTitle(from, addDays(day, 6)),
      detail: taskCount(tasks.length),
      dropDay: from,
    });
    taskRows(tasks, 'later');
  }
  return rows;
}
