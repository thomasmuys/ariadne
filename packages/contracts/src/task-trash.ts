import { z } from 'zod';
import { ProjectId } from './projects.ts';
import { BulkIds } from './task-bulk.ts';
import { Task, TaskId, TaskKey, TaskTitle } from './tasks.ts';

// Deleted tasks wait in the trash, next to deleted pages, for TRASH_DAYS:
// the user can restore them, with their subtasks, from the Trash or from the
// Undo the app shows right after a delete.

/** A task in the trash, with the tasks that went there inside it. */
export const TrashedTask = z.object({
  /** The task's own id; the trash entry goes by it. */
  id: TaskId,
  key: TaskKey,
  title: TaskTitle,
  /** The project it was in, or null. */
  projectId: ProjectId.nullable(),
  trashedAt: z.iso.datetime(),
  /** How many tasks inside it went to the trash with it. */
  subtasks: z.number().int().nonnegative(),
});
export type TrashedTask = z.infer<typeof TrashedTask>;

export const TaskTrashMethods = {
  /** The tasks in the trash, most recently trashed first. */
  'tasks.listTrash': {
    params: z
      .undefined()
      .or(z.null())
      .transform(() => undefined),
    result: z.array(TrashedTask),
  },
  /**
   * Puts trashed tasks and the tasks inside them back where they were: in
   * their status at their old place, under their parent while it still
   * exists, with the labels, custom fields, blocking links and time entries
   * that still apply. All or nothing; returns the restored tasks.
   */
  'tasks.untrash': {
    params: z.object({ ids: BulkIds }),
    result: z.object({ restored: z.array(Task) }),
  },
  /** Deletes a trashed task and the tasks inside it for good. */
  'tasks.deleteForever': {
    params: z.object({ id: TaskId }),
    result: z.object({ deleted: z.array(TaskId) }),
  },
  /**
   * Deletes the trashed tasks `ids` (the ones the user saw) and the tasks
   * inside them for good. Tasks trashed since stay.
   */
  'tasks.emptyTrash': {
    params: z.object({ ids: z.array(TaskId).max(10_000) }),
    result: z.object({ deleted: z.array(TaskId) }),
  },
} as const;
