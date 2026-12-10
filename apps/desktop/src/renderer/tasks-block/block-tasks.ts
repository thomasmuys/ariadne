import {
  TASK_STATUSES,
  type Task,
  type TaskStatus,
  type TasksBlockFilter,
} from '@ariadne/contracts';
import { filterTasks, NO_FILTERS, sortTasks } from '../task-fields.ts';

/** The statuses a block's filter lets through, in board order. */
export function statusesOf(filter: TasksBlockFilter): TaskStatus[] {
  switch (filter.status) {
    case 'any':
      return [...TASK_STATUSES];
    case 'open':
      return ['todo', 'doing'];
    default:
      return [filter.status];
  }
}

/**
 * The tasks a block shows: those in its project, with its label and epic
 * (read as the task view's filters read them), and of its statuses. A task
 * in `kept` (ticked in this block) shows whatever its status, so it does
 * not vanish from under the pointer.
 */
export function blockTasks(
  tasks: readonly Task[],
  filter: TasksBlockFilter,
  kept: ReadonlySet<string>,
): Task[] {
  const statuses = statusesOf(filter);
  const inProject =
    filter.project === 'any'
      ? tasks
      : tasks.filter((task) => task.projectId === filter.project);
  // Only label and epic are set, so the day and sprint don't matter.
  return filterTasks(
    inProject,
    { ...NO_FILTERS, label: filter.label, epic: filter.epic },
    '',
  ).filter((task) => statuses.includes(task.status) || kept.has(task.id));
}

/** Each status's tasks in their own order, for the statuses given. */
export function byStatus(
  tasks: readonly Task[],
  statuses: readonly TaskStatus[],
): { status: TaskStatus; tasks: Task[] }[] {
  return statuses.map((status) => ({
    status,
    tasks: sortTasks(
      tasks.filter((task) => task.status === status),
      'manual',
    ),
  }));
}

/**
 * The board's columns: the filter's statuses, plus any other status a kept
 * task moved to, in board order.
 */
export function boardColumns(
  shown: readonly Task[],
  filter: TasksBlockFilter,
): { status: TaskStatus; tasks: Task[] }[] {
  const wanted = new Set(statusesOf(filter));
  for (const task of shown) wanted.add(task.status);
  return byStatus(
    shown,
    TASK_STATUSES.filter((status) => wanted.has(status)),
  );
}

/**
 * The list's rows: by status, then in each status's order. A kept task
 * stays in the row it had before (`previous`, the ids shown last), so
 * ticking one never moves the next under the pointer.
 */
export function listRows(
  shown: readonly Task[],
  previous: readonly string[],
  kept: ReadonlySet<string>,
): Task[] {
  const rows = byStatus(shown, TASK_STATUSES)
    .flatMap((column) => column.tasks)
    .filter((task) => !kept.has(task.id) || !previous.includes(task.id));
  const stay = shown
    .filter((task) => kept.has(task.id) && previous.includes(task.id))
    .sort((a, b) => previous.indexOf(a.id) - previous.indexOf(b.id));
  for (const task of stay) {
    rows.splice(Math.min(previous.indexOf(task.id), rows.length), 0, task);
  }
  return rows;
}
