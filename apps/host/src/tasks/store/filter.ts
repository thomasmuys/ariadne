import {
  descendantsOf,
  matchesDue,
  matchesPriority,
  type DUE_FILTERS,
  type PRIORITY_FILTERS,
  type Task,
  type TaskStatus,
} from '@ariadne/contracts';

/** Which tasks `TaskStore.list` keeps. Every field left out keeps all. */
export interface TaskFilter {
  /** `open` is to do and doing. */
  status?: 'open' | 'all' | TaskStatus | undefined;
  /** This priority or higher; `none` keeps those without one. */
  priority?: (typeof PRIORITY_FILTERS)[number] | undefined;
  due?: (typeof DUE_FILTERS)[number] | undefined;
  labelId?: string | undefined;
  /** Only tasks inside this one, at any depth. */
  insideId?: string | undefined;
  projectId?: string | undefined;
  /** Only tasks made from this agent run's plan. */
  fromRun?: string | undefined;
  /** The local day due dates are compared with, as YYYY-MM-DD. */
  today: string;
}

const matchesStatus = (task: Task, status: TaskFilter['status'] = 'all') =>
  status === 'all' ||
  (status === 'open' ? task.status !== 'done' : task.status === status);

/** The tasks in `all` that pass `filter`, in the same order. */
export function filterTasks(all: readonly Task[], filter: TaskFilter): Task[] {
  const {
    priority = 'any',
    due = 'any',
    labelId,
    insideId,
    projectId,
    fromRun,
  } = filter;
  const within =
    insideId === undefined
      ? undefined
      : new Set(descendantsOf(all, insideId).map((task) => task.id));
  return all.filter(
    (task) =>
      matchesStatus(task, filter.status) &&
      matchesPriority(task.priority, priority) &&
      matchesDue(task, due, filter.today) &&
      (labelId === undefined || task.labels.includes(labelId)) &&
      (within === undefined || within.has(task.id)) &&
      (projectId === undefined || task.projectId === projectId) &&
      (fromRun === undefined || task.fromRun === fromRun),
  );
}
