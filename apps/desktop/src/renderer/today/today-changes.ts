import type { Task, TaskStatus } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';

/** What Today's lists need to change tasks and follow the answers. */
export interface TodayChangesOptions {
  api: Pick<AriadneBridge, 'call'>;
  /** Every task as last loaded. */
  tasks(): readonly Task[];
  /** Today as `YYYY-MM-DD`. */
  today(): string;
  /** Takes tasks this window changed: the host tells only other windows. */
  take(changed: readonly Task[]): void;
  /** Loads every task again, after an undo the host answers without them. */
  reload(): Promise<void>;
  /** Draws the lists again, with changes on their way shown. */
  redraw(): void;
  onError(error: unknown): void;
}

/** A change Today's lists can take back, and what it did in words. */
export interface TodayUndo {
  text: string;
  run(): Promise<void>;
}

export interface TodayChanges {
  /** Every task, with the changes still on their way shown over it. */
  shown(): Task[];
  /** Puts task `id` at `index` among today's planned tasks. */
  move(id: string, index: number, planned: readonly Task[]): void;
  /** Finishes a task, or opens it again. */
  finish(task: Task, done: boolean): void;
  /**
   * Adds tasks to Today (`on`; ones from yesterday are kept for today) or
   * takes them out. Resolves to what undoes it, or undefined when nothing
   * changed or it failed.
   */
  set(ids: readonly string[], on: boolean): Promise<TodayUndo | undefined>;
}

type Overlay = Partial<Pick<Task, 'today' | 'status'>>;

/**
 * Today's changes, shown at once and sent to the host. Each task's change
 * stays shown over the loaded tasks until its own answer lands, so a redraw
 * meanwhile never puts the old order back under the user.
 */
export function createTodayChanges(options: TodayChangesOptions): TodayChanges {
  const { api, onError } = options;
  const pending = new Map<string, Overlay>();

  /** Shows `overlays`, sends `work`, and takes its answer or puts them back. */
  async function sending<T>(
    overlays: ReadonlyMap<string, Overlay>,
    work: () => Promise<T>,
    changedOf: (answer: T) => readonly Task[],
  ): Promise<T | undefined> {
    const mine = new Map<string, Overlay>();
    for (const [id, overlay] of overlays) {
      const shown = { ...pending.get(id), ...overlay };
      mine.set(id, shown);
      pending.set(id, shown);
    }
    options.redraw();
    const settle = () => {
      // A later change to the same task keeps its own overlay.
      for (const [id, shown] of mine)
        if (pending.get(id) === shown) pending.delete(id);
    };
    try {
      const answer = await work();
      settle();
      options.take(changedOf(answer));
      return answer;
    } catch (error) {
      settle();
      options.redraw();
      onError(error);
      return undefined;
    }
  }

  return {
    shown: () =>
      options.tasks().map((task) => {
        const overlay = pending.get(task.id);
        return overlay ? { ...task, ...overlay } : task;
      }),
    move(id, index, planned) {
      const order = planned.map((task) => task.id).filter((t) => t !== id);
      order.splice(index, 0, id);
      const day = options.today();
      const overlays = new Map<string, Overlay>(
        order.map((task, position) => [task, { today: { day, position } }]),
      );
      void sending(
        overlays,
        () => api.call('tasks.planToday', { ids: [id], day, index }),
        ({ changed }) => changed,
      );
    },
    finish(task, done) {
      const status: TaskStatus = done ? 'done' : 'todo';
      // At the end of its new status, as ticking it in the task list does.
      const index = options
        .tasks()
        .filter((t) => t.status === status && t.id !== task.id).length;
      void sending(
        new Map([[task.id, { status }]]),
        () =>
          api.call('tasks.move', {
            id: task.id,
            status,
            index,
            subtasks: 'open',
          }),
        (changed) => changed,
      );
    },
    async set(ids, on) {
      const day = options.today();
      const overlays = new Map<string, Overlay>(
        ids.map((id) => [
          id,
          { today: on ? { day, position: Infinity } : null },
        ]),
      );
      const answer = await sending(
        overlays,
        () =>
          api.call('tasks.changeMany', {
            ids: [...ids],
            change: { field: 'today', on, day },
          }),
        (result) => result.changed,
      );
      const undo = answer?.undo;
      if (!undo) return undefined;
      return {
        text: todayWords(ids.length, on),
        run: () =>
          api.call('tasks.undoMany', { undo }).then(() => options.reload()),
      };
    },
  };
}

/** What a change to Today did: `Removed 3 tasks from Today.` */
export function todayWords(count: number, on: boolean): string {
  const tasks = count === 1 ? 'the task' : `${count} tasks`;
  return on ? `Kept ${tasks} for today.` : `Removed ${tasks} from Today.`;
}
