import { z } from 'zod';
import { YjsUpdate } from './pages.ts';
import { TaskActivityEntry, TaskCommentId } from './task-activity.ts';
import { TaskId } from './tasks.ts';

/** A comment's words as the editor wrote them: a whole Yjs state, in base64. */
const CommentState = YjsUpdate.min(1);

/**
 * Comments on tasks. Each one is an entry of the task's activity, which
 * every call returns as it now stands. Only the comment's author may edit,
 * delete or restore it; from the app that is the user.
 */
export const TaskCommentMethods = {
  /** Comments on task `taskId`. Refused when it has no words. */
  'tasks.comments.add': {
    params: z.object({ taskId: TaskId, state: CommentState }),
    result: TaskActivityEntry,
  },
  /** Replaces a comment's words, and notes when. */
  'tasks.comments.edit': {
    params: z.object({ id: TaskCommentId, state: CommentState }),
    result: TaskActivityEntry,
  },
  /** Deletes a comment's words; its entry says it was deleted. */
  'tasks.comments.delete': {
    params: z.object({ id: TaskCommentId }),
    result: TaskActivityEntry,
  },
  /** Puts a deleted comment's words back, to undo a delete. */
  'tasks.comments.restore': {
    params: z.object({ id: TaskCommentId, state: CommentState }),
    result: TaskActivityEntry,
  },
} as const;
