import { z } from 'zod';
import { BulkIds } from './task-bulk.ts';
import { Task, TaskDueDate } from './tasks.ts';

// Today: the tasks the user chose to do today, in their own order, apart
// from due dates (a due date says when something must be done, not what
// you plan to do). A task keeps the day it was chosen for; one left
// unfinished shows the next day under From yesterday, to keep or clear.

export const TaskTodayMethods = {
  /**
   * Puts tasks `ids` in Today for `day`, in the order given, at `index`
   * among the tasks already there (the end when left out). Tasks already in
   * it move there; tasks chosen on an earlier day are kept for `day`.
   * Returns every task that changed.
   */
  'tasks.planToday': {
    params: z.object({
      ids: BulkIds,
      day: TaskDueDate,
      index: z.number().int().nonnegative().optional(),
    }),
    result: z.object({ changed: z.array(Task) }),
  },
} as const;

/** What Today lists on `today`. */
export interface TodayLists<T extends Task = Task> {
  /** Chosen for today (or later), done ones too, in the user's order. */
  planned: T[];
  /** Chosen on an earlier day and not done yet, oldest day first. */
  fromYesterday: T[];
}

type Planned = Pick<Task, 'today' | 'status' | 'key'>;

/** Whether `task` is chosen for `today`, not only left from an earlier day. */
export function plannedOn(task: Pick<Task, 'today'>, today: string): boolean {
  return task.today !== null && task.today.day >= today;
}

/** Whether `task` shows in Today on `today`, in either list. */
export function inToday(task: Planned, today: string): boolean {
  return (
    plannedOn(task, today) || (task.today !== null && task.status !== 'done')
  );
}

const keyNumber = (task: Planned) => Number(task.key.slice(2));

/** Today's place, then the day, then the key: the order Today shows. */
export function todayOrder(a: Planned, b: Planned): number {
  const x = a.today;
  const y = b.today;
  if (!x || !y) return Number(!x) - Number(!y);
  return (
    x.day.localeCompare(y.day) ||
    x.position - y.position ||
    keyNumber(a) - keyNumber(b)
  );
}

/** The tasks Today shows on `today` (`YYYY-MM-DD`), in order. */
export function todayLists<T extends Task>(
  tasks: readonly T[],
  today: string,
): TodayLists<T> {
  const planned: T[] = [];
  const fromYesterday: T[] = [];
  for (const task of tasks) {
    if (!inToday(task, today)) continue;
    (plannedOn(task, today) ? planned : fromYesterday).push(task);
  }
  // Planned ones all share today's day, bar one chosen for a later day.
  const byPlace = (a: T, b: T) =>
    (a.today?.position ?? 0) - (b.today?.position ?? 0) ||
    keyNumber(a) - keyNumber(b);
  return {
    planned: planned.sort(byPlace),
    fromYesterday: fromYesterday.sort(todayOrder),
  };
}

/** How many tasks in Today are still open: the count by Today in the sidebar. */
export function todayCount(tasks: readonly Task[], today: string): number {
  return tasks.filter((task) => inToday(task, today) && task.status !== 'done')
    .length;
}
