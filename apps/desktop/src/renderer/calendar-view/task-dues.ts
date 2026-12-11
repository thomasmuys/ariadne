import type { Task } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { latestAnswerPer } from '../latest-answer.ts';
import type { ShowNotice } from '../notice.ts';
import { dayName } from '../tasks/task-calendar.ts';

/** Due dates the Calendar view moves tasks to, shown before the host answers. */
export interface TaskDues {
  /** A task's due date, with a change still on its way to the host. */
  dueOf(task: Task): string | null;
  /** Moves a task to `due` and offers to undo it. */
  move(task: Task, due: string): void;
}

export interface TaskDuesOptions {
  api: Pick<AriadneBridge, 'call'>;
  /** Takes the task the host saved into the window's task list. */
  takeTask(task: Task): void;
  /** Loads every task again, after the host refused a change. */
  loadTasks(): Promise<void>;
  showNotice: ShowNotice;
  onError(error: unknown): void;
  /** Draws the view again. */
  changed(): void;
}

/**
 * Sends due dates for the Calendar view. A date shows from the moment it is
 * sent until the last answer for its task lands; only the newest answer is
 * taken, so an older one never moves a task back. A refused change goes
 * back on screen and says so. Answers land after the view closes too: the
 * window's task list must hear of the change, as the host never echoes it.
 */
export function createTaskDues(options: TaskDuesOptions): TaskDues {
  const { api, changed } = options;
  /** Dates sent and not answered yet, by task, with how many are on their way. */
  const pending = new Map<string, { due: string | null; count: number }>();
  const sends = latestAnswerPer<string>();

  function send(task: Task, due: string | null): void {
    const sent = sends.ask(task.id);
    pending.set(task.id, {
      due,
      count: (pending.get(task.id)?.count ?? 0) + 1,
    });
    changed();
    api
      .call('tasks.setFields', { id: task.id, dueDate: due })
      .then(
        (saved) => {
          if (!sent.stale()) options.takeTask(saved);
        },
        (error: unknown) => {
          options.onError(error);
          pending.delete(task.id);
          void options.loadTasks().catch(options.onError);
        },
      )
      .finally(() => {
        const now = pending.get(task.id);
        if (!now) return changed();
        if (now.count > 1) now.count -= 1;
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
      options.showNotice(`${task.key} is due ${dayName(due)}.`, {
        label: 'Undo',
        name: `Undo moving ${task.key}`,
        run: () => send(task, before),
      });
    },
  };
}
