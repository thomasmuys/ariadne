import { z } from 'zod';
import { YjsState } from './pages.ts';
import { RunId } from './runs.ts';
import { TaskRepeat } from './task-repeat.ts';
import {
  TaskDueDate,
  TaskId,
  TaskKey,
  TaskKind,
  TaskPriority,
  TaskStatus,
} from './tasks.ts';

/**
 * Who changed a task: the user, the assistant in the chat, or an agent.
 * An agent Ariadne started names its run, which the feed links to; one the
 * user connected themselves (`name` null) is just "an agent".
 */
export const TaskActor = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('user') }),
  z.object({ kind: z.literal('assistant') }),
  z.object({
    kind: z.literal('agent'),
    /** The agent's name, such as Claude Code, or null when not known. */
    name: z.string().nullable(),
    runId: RunId.nullable(),
  }),
]);
export type TaskActor = z.infer<typeof TaskActor>;

/** A project, sprint, label or custom field as named when the change was made. */
export const ActivityRef = z.object({ id: z.string(), name: z.string() });
export type ActivityRef = z.infer<typeof ActivityRef>;

/** Another task as it was when the change was made. */
export const ActivityTaskRef = z.object({
  id: TaskId,
  key: TaskKey,
  title: z.string(),
});
export type ActivityTaskRef = z.infer<typeof ActivityTaskRef>;

const from = <T extends z.ZodType>(value: T) => ({ from: value, to: value });
const set = <T extends z.ZodType>(item: T) => ({
  added: z.array(item),
  removed: z.array(item),
});

/**
 * One field a change set. Others are named as they were then, so a label
 * renamed or a task deleted since still reads as it did.
 */
export const TaskActivityChange = z.discriminatedUnion('field', [
  z.object({ field: z.literal('title'), ...from(z.string()) }),
  z.object({ field: z.literal('status'), ...from(TaskStatus) }),
  z.object({ field: z.literal('priority'), ...from(TaskPriority) }),
  z.object({ field: z.literal('dueDate'), ...from(TaskDueDate.nullable()) }),
  z.object({ field: z.literal('kind'), ...from(TaskKind) }),
  z.object({ field: z.literal('repeat'), ...from(TaskRepeat.nullable()) }),
  z.object({ field: z.literal('project'), ...from(ActivityRef.nullable()) }),
  z.object({ field: z.literal('sprint'), ...from(ActivityRef.nullable()) }),
  z.object({
    field: z.literal('parent'),
    ...from(ActivityTaskRef.nullable()),
  }),
  z.object({ field: z.literal('labels'), ...set(ActivityRef) }),
  z.object({ field: z.literal('blockedBy'), ...set(ActivityTaskRef) }),
  z.object({ field: z.literal('blocks'), ...set(ActivityTaskRef) }),
  /** A custom field, its values as the task shows them. */
  z.object({
    field: z.literal('custom'),
    custom: ActivityRef,
    ...from(z.string().nullable()),
  }),
  /** Finishing a repeating task made its next copy. */
  z.object({ field: z.literal('repeatedAs'), task: ActivityTaskRef }),
]);
export type TaskActivityChange = z.infer<typeof TaskActivityChange>;
export type ActivityField = TaskActivityChange['field'];

/**
 * What happened: the task was made (by someone, or as the next copy of a
 * repeating task), changed, moved to the trash or brought back, or someone
 * commented on it.
 */
export const TASK_ACTIVITY_KINDS = [
  'created',
  'changed',
  'trashed',
  'restored',
  'commented',
] as const;
export const TaskActivityKind = z.enum(TASK_ACTIVITY_KINDS);
export type TaskActivityKind = z.infer<typeof TaskActivityKind>;

export const TaskCommentId = z.uuid();
export type TaskCommentId = z.infer<typeof TaskCommentId>;

/**
 * A comment on a task. Its author and when it was written are its entry's;
 * only its author may edit or delete it. A deleted comment keeps its place
 * in the activity, without its words.
 */
export const TaskComment = z.object({
  id: TaskCommentId,
  /** Its words as a Yjs state, the way a page holds them; empty once deleted. */
  state: YjsState,
  editedAt: z.iso.datetime().nullable(),
  deletedAt: z.iso.datetime().nullable(),
});
export type TaskComment = z.infer<typeof TaskComment>;

/**
 * One entry in a task's activity. One action writes one entry per task it
 * touched, however many fields it set: a bulk change, an undo, a restore.
 */
export const TaskActivityEntry = z.object({
  /** Grows with every entry, so later entries have larger ids. */
  id: z.number().int().positive(),
  taskId: TaskId,
  at: z.iso.datetime(),
  actor: TaskActor,
  kind: TaskActivityKind,
  /** The fields it set; for `created`, those set beyond the defaults. */
  changes: z.array(TaskActivityChange),
  /** For a copy a repeating task made: the task it repeats. */
  repeatOf: ActivityTaskRef.nullable(),
  /** For a `commented` entry: the comment. */
  comment: TaskComment.optional(),
});
export type TaskActivityEntry = z.infer<typeof TaskActivityEntry>;

/** Entries one call returns by default, and at most. */
export const ACTIVITY_PAGE = 50;
export const MAX_ACTIVITY_PAGE = 200;

export const TaskActivityMethods = {
  /**
   * A task's activity, newest first: the latest `limit` entries, or those
   * older than entry `before` to load more.
   */
  'tasks.activity': {
    params: z.object({
      taskId: TaskId,
      before: z.number().int().positive().optional(),
      limit: z.number().int().min(1).max(MAX_ACTIVITY_PAGE).optional(),
    }),
    result: z.object({
      entries: z.array(TaskActivityEntry),
      /** Whether older entries are left to load. */
      more: z.boolean(),
    }),
  },
} as const;
