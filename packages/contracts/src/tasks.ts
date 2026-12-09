import { z } from 'zod';
import { PageRef, YjsState, YjsUpdate } from './pages.ts';

export const TaskId = z.uuid();
export type TaskId = z.infer<typeof TaskId>;

/** Where a task stands. The board shows one column per status, in this order. */
export const TASK_STATUSES = ['todo', 'doing', 'done'] as const;
export const TaskStatus = z.enum(TASK_STATUSES);
export type TaskStatus = z.infer<typeof TaskStatus>;

export const TaskTitle = z.string().max(500);

/** How urgent a task is, from least to most. */
export const TASK_PRIORITIES = [
  'none',
  'low',
  'medium',
  'high',
  'urgent',
] as const;
export const TaskPriority = z.enum(TASK_PRIORITIES);
export type TaskPriority = z.infer<typeof TaskPriority>;

/** A due date as a calendar day (`2026-12-31`), without a time or zone. */
export const TaskDueDate = z.iso.date();

export const TaskLabelId = z.uuid();
export type TaskLabelId = z.infer<typeof TaskLabelId>;

/** The colours a label can have; clients map each to a theme colour. */
export const LABEL_COLORS = [
  'gray',
  'red',
  'orange',
  'yellow',
  'green',
  'teal',
  'blue',
  'purple',
  'pink',
] as const;
export const LabelColor = z.enum(LABEL_COLORS);
export type LabelColor = z.infer<typeof LabelColor>;

/** A label's name: one line, no surrounding spaces. */
export const TaskLabelName = z
  .string()
  .transform((name) => name.replace(/\s+/g, ' ').trim())
  .pipe(z.string().min(1, 'Give the label a name.').max(40));

/** A label tasks can carry. Names are unique, ignoring case. */
export const TaskLabel = z.object({
  id: TaskLabelId,
  name: z.string(),
  color: LabelColor,
});
export type TaskLabel = z.infer<typeof TaskLabel>;

/** Most labels one task can carry. */
export const MAX_TASK_LABELS = 20;

/** A task's short handle, such as `T-12`. */
export const TaskKey = z.string().regex(/^T-\d+$/);

/**
 * Where a task chip points, in Markdown for agents:
 * `[T-12 Title](ariadne:task/<id>)`.
 */
export const TASK_LINK_PREFIX = 'ariadne:task/';

/** One task. Its description lives in a separate Yjs document, like a page's content. */
export const Task = z.object({
  id: TaskId,
  /** Short handle people and agents type, such as `T-12`. Never reused. */
  key: TaskKey,
  title: TaskTitle,
  status: TaskStatus,
  /** Position within its status, from 0. */
  position: z.number().int().nonnegative(),
  priority: TaskPriority,
  /** The day it is due, or null. */
  dueDate: TaskDueDate.nullable(),
  /** Its labels' ids, ordered by label name. */
  labels: z.array(TaskLabelId),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Task = z.infer<typeof Task>;

export const TaskMethods = {
  /** Every task, ordered by status then position. */
  'tasks.list': {
    params: z
      .undefined()
      .or(z.null())
      .transform(() => undefined),
    result: z.array(Task),
  },
  /** Adds a task at the end of its status. */
  'tasks.create': {
    params: z
      .object({
        title: TaskTitle.default(''),
        status: TaskStatus.default('todo'),
      })
      .prefault({}),
    result: Task,
  },
  'tasks.rename': {
    params: z.object({ id: TaskId, title: TaskTitle }),
    result: Task,
  },
  /** Moves a task to `status` at `index`. Returns every task that changed. */
  'tasks.move': {
    params: z.object({
      id: TaskId,
      status: TaskStatus,
      index: z.number().int().nonnegative(),
    }),
    result: z.array(Task),
  },
  /**
   * Sets a task's priority, due date (null clears it) or labels (the whole
   * set). Fields left out stay as they are.
   */
  'tasks.setFields': {
    params: z.object({
      id: TaskId,
      priority: TaskPriority.optional(),
      dueDate: TaskDueDate.nullable().optional(),
      labels: z.array(TaskLabelId).max(MAX_TASK_LABELS).optional(),
    }),
    result: Task,
  },
  /** Every label, by name. */
  'taskLabels.list': {
    params: z
      .undefined()
      .or(z.null())
      .transform(() => undefined),
    result: z.array(TaskLabel),
  },
  /**
   * Adds a label, or returns the one with that name (any case). Without a
   * colour, one is picked.
   */
  'taskLabels.create': {
    params: z.object({ name: TaskLabelName, color: LabelColor.optional() }),
    result: TaskLabel,
  },
  /** Renames or recolours a label. */
  'taskLabels.update': {
    params: z.object({
      id: TaskLabelId,
      name: TaskLabelName.optional(),
      color: LabelColor.optional(),
    }),
    result: TaskLabel,
  },
  /** Deletes a label and takes it off every task. */
  'taskLabels.delete': {
    params: z.object({ id: TaskLabelId }),
    result: z.object({ deleted: TaskLabelId }),
  },
  'tasks.delete': {
    params: z.object({ id: TaskId }),
    result: z.object({ deleted: TaskId }),
  },
  /** The description's full Yjs state. */
  'tasks.load': {
    params: z.object({ id: TaskId }),
    result: z.object({ state: YjsState }),
  },
  /** Applies a Yjs update to the description and stores the result. */
  'tasks.update': {
    params: z.object({ id: TaskId, update: YjsUpdate }),
    result: z.object({ updatedAt: z.iso.datetime() }),
  },
  /** The pages that mention the task with a chip, by title. */
  'tasks.mentions': {
    params: z.object({ id: TaskId }),
    result: z.array(PageRef),
  },
} as const;

/** Events the host pushes about tasks. */
export const TaskEvents = [
  /** Tasks or labels were created, changed, moved or deleted. */
  z.object({
    type: z.literal('event'),
    event: z.literal('tasks.changed'),
    data: z.object({}),
  }),
  /** A Yjs update to a task's description, made by someone else. */
  z.object({
    type: z.literal('event'),
    event: z.literal('task.updated'),
    data: z.object({
      id: TaskId,
      update: z.string(),
      by: z.literal('ai').optional(),
    }),
  }),
  /**
   * Pages started or stopped mentioning these tasks. Sent to every client,
   * including the one that made the change.
   */
  z.object({
    type: z.literal('event'),
    event: z.literal('taskMentions.changed'),
    data: z.object({ ids: z.array(TaskId) }),
  }),
] as const;

/** Shows tasks of a priority or higher; `none` shows those without one. */
export const PRIORITY_FILTERS = ['any', ...TASK_PRIORITIES] as const;
export type PriorityFilter = (typeof PRIORITY_FILTERS)[number];

/**
 * Shows tasks by due date: past due and not done, due today, due this week
 * (Monday to Sunday), due after this week, or without a date.
 */
export const DUE_FILTERS = [
  'any',
  'overdue',
  'today',
  'week',
  'later',
  'none',
] as const;
export type DueFilter = (typeof DUE_FILTERS)[number];

/** A day as `YYYY-MM-DD` in local time. */
export function localDay(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The Monday and Sunday of the week that holds `today` (`YYYY-MM-DD`). */
export function weekOf(today: string): { start: string; end: string } {
  const [y, m, d] = today.split('-').map(Number) as [number, number, number];
  // Noon UTC keeps the arithmetic clear of daylight saving changes.
  const day = new Date(Date.UTC(y, m - 1, d, 12));
  const fromMonday = (day.getUTCDay() + 6) % 7;
  const shift = (days: number) =>
    new Date(day.getTime() + days * 86_400_000).toISOString().slice(0, 10);
  return { start: shift(-fromMonday), end: shift(6 - fromMonday) };
}

export function matchesPriority(
  priority: TaskPriority,
  filter: PriorityFilter,
): boolean {
  if (filter === 'any') return true;
  if (filter === 'none') return priority === 'none';
  return TASK_PRIORITIES.indexOf(priority) >= TASK_PRIORITIES.indexOf(filter);
}

export function matchesDue(
  task: Pick<Task, 'dueDate' | 'status'>,
  filter: DueFilter,
  today: string,
): boolean {
  const due = task.dueDate;
  switch (filter) {
    case 'any':
      return true;
    case 'none':
      return due === null;
    case 'overdue':
      return due !== null && due < today && task.status !== 'done';
    case 'today':
      return due === today;
    case 'week': {
      const { start, end } = weekOf(today);
      return due !== null && due >= start && due <= end;
    }
    case 'later':
      return due !== null && due > weekOf(today).end;
  }
}
