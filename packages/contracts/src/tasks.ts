import { z } from 'zod';
import { PageRef, YjsState, YjsUpdate } from './pages.ts';

export const TaskId = z.uuid();
export type TaskId = z.infer<typeof TaskId>;

/** Where a task stands. The board shows one column per status, in this order. */
export const TASK_STATUSES = ['todo', 'doing', 'done'] as const;
export const TaskStatus = z.enum(TASK_STATUSES);
export type TaskStatus = z.infer<typeof TaskStatus>;

export const TaskTitle = z.string().max(500);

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
  /** Tasks were created, renamed, moved or deleted. */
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
