import type { Task } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { latestAnswerPer, type Asked } from '../latest-answer.ts';
import type { NoticeAction } from '../notice.ts';
import { dayName } from '../tasks/task-calendar.ts';

/**
 * Due dates a view moves tasks to, shown before the host answers. The
 * Calendar view, Upcoming and the task view's calendar all keep theirs here.
 */
export interface TaskDues {
  /** A task's due date, with a change still on its way to the host. */
  dueOf(task: Task): string | null;
  /**
   * Moves a task to `due` (no date when null), says so and offers to undo
   * it. Moving it to the date it already has does nothing.
   */
  move(task: Task, due: string | null): void;
}

export interface TaskDuesOptions {
  /**
   * Sends a task's new due date to the host and takes the saved task into
   * the view's list, but only while `sent` is not stale: a newer date for
   * the task went out since, and its answer is the one to keep. Settles
   * once the host answered. It rejects when the host refused the change,
   * unless it reports the refusal and reloads by itself.
   */
  save(task: Task, due: string | null, sent: Asked): Promise<void>;
  /** Loads every task again, after the host refused a change. */
  reload(): Promise<void>;
  /** Says a task moved, with its Undo. */
  tell(text: string, undo: NoticeAction): void;
  onError(error: unknown): void;
  /** Draws the view again. */
  changed(): void;
}

/**
 * Sends due dates for a view. A date shows from the moment it is sent until
 * the last answer for its task lands; only the newest answer is taken, so
 * an older one never moves a task back. A refused change goes back on
 * screen and is reported. Answers land after the view closes too: the
 * window's task list must hear of the change, as the host never echoes it.
 */
export function createTaskDues(options: TaskDuesOptions): TaskDues {
  const { changed } = options;
  /** Dates sent and not answered yet, by task, with how many are on their way. */
  const pending = new Map<string, { due: string | null; count: number }>();
  /** The newest send of each task's due date. */
  const sends = latestAnswerPer<string>();

  function send(task: Task, due: string | null): void {
    const sent = sends.ask(task.id);
    pending.set(task.id, {
      due,
      count: (pending.get(task.id)?.count ?? 0) + 1,
    });
    changed();
    options
      .save(task, due, sent)
      .catch((error: unknown) => {
        options.onError(error);
        pending.delete(task.id);
        void options.reload().catch(options.onError);
      })
      .finally(() => {
        const now = pending.get(task.id);
        if (now && now.count > 1) now.count -= 1;
        else pending.delete(task.id);
        changed();
      });
  }

  function dueOf(task: Task): string | null {
    // An object around the date, not `??`: a date on its way may be null.
    const sent = pending.get(task.id);
    return sent ? sent.due : task.dueDate;
  }

  return {
    dueOf,
    move(task, due) {
      const before = dueOf(task);
      if (before === due) return;
      send(task, due);
      options.tell(
        due
          ? `${task.key} is due ${dayName(due)}.`
          : `${task.key} has no date.`,
        {
          label: 'Undo',
          name: `Undo moving ${task.key}`,
          run: () => send(task, before),
        },
      );
    },
  };
}

/**
 * Saves due dates with `tasks.setFields` for a view outside the task view,
 * handing the newest answer for each task to `take`.
 */
export function saveWithHost(
  api: Pick<AriadneBridge, 'call'>,
  take: (task: Task) => void,
): TaskDuesOptions['save'] {
  return async (task, due, sent) => {
    const saved = await api.call('tasks.setFields', {
      id: task.id,
      dueDate: due,
    });
    if (!sent.stale()) take(saved);
  };
}
