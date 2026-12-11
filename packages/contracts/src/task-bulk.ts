import { z } from 'zod';
import { ProjectId } from './projects.ts';
import {
  Task,
  TaskDueDate,
  TaskId,
  TaskLabelId,
  TaskPriority,
  TaskStatus,
} from './tasks.ts';

// Changing several tasks at once: the app selects tasks in the list, table
// or board and sends one change for all of them, which one undo takes back.

/** Most tasks one change or delete takes. */
export const MAX_BULK_TASKS = 1000;

/** The tasks a change applies to: each once. */
export const BulkIds = z
  .array(TaskId)
  .min(1)
  .max(MAX_BULK_TASKS)
  .refine((ids) => new Set(ids).size === ids.length, {
    error: 'Name each task once.',
  });

/** One change made to every task named. */
export const BulkTaskChange = z.discriminatedUnion('field', [
  /** Moves each to the end of `status`; open subtasks stay as they are. */
  z.object({ field: z.literal('status'), status: TaskStatus }),
  z.object({ field: z.literal('priority'), priority: TaskPriority }),
  /** Null clears it. */
  z.object({ field: z.literal('dueDate'), dueDate: TaskDueDate.nullable() }),
  /** Null takes them out of every project. */
  z.object({ field: z.literal('project'), projectId: ProjectId.nullable() }),
  /** Adds the label to each (`on`), or takes it off. */
  z.object({
    field: z.literal('label'),
    labelId: TaskLabelId,
    on: z.boolean(),
  }),
  /**
   * Adds each to the end of Today for `day` (`on`), or takes it out. One
   * chosen on an earlier day is kept for `day`.
   */
  z.object({ field: z.literal('today'), on: z.boolean(), day: TaskDueDate }),
]);
export type BulkTaskChange = z.infer<typeof BulkTaskChange>;

/** What takes one change to several tasks back, while the host runs. */
export const BulkUndoId = z.uuid();
export type BulkUndoId = z.infer<typeof BulkUndoId>;

export const TaskBulkMethods = {
  /**
   * Makes one change to every task named, all or nothing: one the change
   * cannot apply to (a label on a task that has 20 already) refuses the
   * whole change, naming the task. Returns every task that changed, the copies
   * finished repeating tasks left included, and what undoes it, or null
   * when nothing changed.
   */
  'tasks.changeMany': {
    params: z.object({ ids: BulkIds, change: BulkTaskChange }),
    result: z.object({ changed: z.array(Task), undo: BulkUndoId.nullable() }),
  },
  /**
   * Takes back a change made with `tasks.changeMany`: each field it set that
   * still holds what it set goes back, and the copies it made go unless
   * they changed since. The host keeps the last few changes until it stops.
   */
  'tasks.undoMany': {
    params: z.object({ undo: BulkUndoId }),
    result: z.object({}),
  },
  /**
   * Moves every task named, and the tasks inside them, to the trash, all or
   * nothing. `deleted` lists every task that left the list, `trashed` the
   * trash entries made, which `tasks.untrash` takes to bring them back.
   */
  'tasks.deleteMany': {
    params: z.object({ ids: BulkIds }),
    result: z.object({
      deleted: z.array(TaskId),
      trashed: z.array(TaskId),
    }),
  },
} as const;
