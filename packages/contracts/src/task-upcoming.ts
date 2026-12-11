import { addDays } from './task-repeat.ts';
import { weekOf, type Task } from './tasks.ts';

// Upcoming: what is coming, day by day. The next seven days each list the
// tasks due that day, then Later lists the tasks due after, a week at a
// time. Overdue tasks come first, so nothing slips past unseen. The app's
// view and the agents' tool group tasks by these same rules.

/** How many days Upcoming lists one by one, today first. */
export const UPCOMING_DAYS = 7;

type Dated = Pick<Task, 'id' | 'dueDate' | 'status'>;

/** The tasks of one day, or of one week under Later. */
export interface UpcomingGroup<T> {
  /** The day, or the Monday of the week, as `YYYY-MM-DD`. */
  day: string;
  /** Open ones first, then done, each in the order given. */
  tasks: T[];
}

export interface Upcoming<T> {
  /** Due before today and not done (or kept), in the order given. */
  overdue: T[];
  /** Today and the six days after it, each even when nothing is due. */
  days: UpcomingGroup<T>[];
  /** Due after the seven days, by week (Monday first), only weeks with tasks. */
  later: UpcomingGroup<T>[];
}

export interface UpcomingOptions {
  /**
   * Tasks to keep where they were though they are done now: one ticked off
   * under Overdue stays until the view is left, so it can be ticked back.
   */
  keep?: ReadonlySet<string>;
}

/** The days Upcoming lists one by one from `today`. */
export function upcomingDays(today: string): string[] {
  return Array.from({ length: UPCOMING_DAYS }, (_, index) =>
    addDays(today, index),
  );
}

/** Puts `task` in the group of `day`, making the group when it is new. */
function add<T>(groups: Map<string, T[]>, day: string, task: T): void {
  const list = groups.get(day);
  if (list) list.push(task);
  else groups.set(day, [task]);
}

/**
 * Groups `tasks` with a due date into Overdue, the next seven days from
 * `today` and Later by week. Tasks without a due date are left out.
 */
export function upcoming<T extends Dated>(
  tasks: readonly T[],
  today: string,
  { keep = new Set() }: UpcomingOptions = {},
): Upcoming<T> {
  const days = upcomingDays(today);
  const lastDay = days.at(-1) ?? today;
  const overdue: T[] = [];
  const byDay = new Map<string, T[]>();
  const byWeek = new Map<string, T[]>();
  // Open ones first: done ones go in on a second pass.
  for (const done of [false, true]) {
    for (const task of tasks) {
      if ((task.status === 'done') !== done) continue;
      const due = task.dueDate;
      if (due === null) continue;
      if (due < today) {
        if (!done || keep.has(task.id)) overdue.push(task);
      } else if (due <= lastDay) add(byDay, due, task);
      else add(byWeek, weekOf(due).start, task);
    }
  }
  return {
    overdue,
    days: days.map((day) => ({ day, tasks: byDay.get(day) ?? [] })),
    later: [...byWeek.keys()]
      .sort()
      .map((day) => ({ day, tasks: byWeek.get(day) ?? [] })),
  };
}
