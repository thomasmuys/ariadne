import type { Task } from '@ariadne/contracts';
import type { NoticeText } from '../run-notices/shown.ts';

/** Longest notification body; the system cuts it shorter anyway. */
const MAX_BODY_CHARS = 200;

/** The notification for a task's reminder: its key and title. */
export function reminderNotice(task: Pick<Task, 'key' | 'title'>): NoticeText {
  const title = task.title.replace(/\s+/g, ' ').trim() || 'Untitled task';
  const body = `${task.key} ${title}`;
  return {
    title: 'Task reminder',
    body:
      body.length > MAX_BODY_CHARS
        ? `${body.slice(0, MAX_BODY_CHARS - 1)}…`
        : body,
  };
}
