import {
  insideAny,
  MAX_TASK_LABELS,
  TASK_STATUSES,
  type BulkTaskChange,
  type Task,
} from '@ariadne/contracts';
import { randomUUID } from 'node:crypto';
import type { WorkspaceDb } from '../db/index.ts';
import { RpcError } from '../rpc.ts';
import { TaskError, type TaskStore } from './store.ts';
import type { Trashed } from './trash.ts';
import {
  restoreTasks,
  sameValue,
  taskDiffs,
  type TaskRestore,
} from './task-undo.ts';

/** How many changes can still be undone; older ones are forgotten. */
const KEPT_UNDOS = 20;

/** What one change to several tasks did. */
export interface BulkResult {
  /** Every task that changed, the copies repeating tasks left included. */
  changed: Task[];
  /** What takes it back, or null when nothing changed. */
  undo: string | null;
}

/**
 * Changes and deletes several tasks at once, all or nothing, and takes a
 * change back as one step. What undoes a change lives in memory: the host
 * keeps the last few until it stops.
 */
export class BulkTaskChanges {
  #db: WorkspaceDb;
  #tasks: TaskStore;
  #undos = new Map<string, Omit<TaskRestore, 'origin'>>();

  constructor({ db, tasks }: { db: WorkspaceDb; tasks: TaskStore }) {
    this.#db = db;
    this.#tasks = tasks;
  }

  /**
   * Makes `change` to every task in `ids`, in board order, so tasks moved to
   * another status keep their order there. One the change cannot apply to
   * refuses all of it, with the task's key in the message.
   */
  change(
    ids: readonly string[],
    change: BulkTaskChange,
    origin?: unknown,
  ): BulkResult {
    const before = this.#tasks.list();
    const targets = this.#targets(before, ids);
    // A parent brings its subtasks into a project; a subtask moved first
    // would leave a parent still in the old one.
    const moved =
      change.field === 'project'
        ? targets.filter((task) => !insideAny(before, task.id, new Set(ids)))
        : targets;
    this.#tasks.hold(() =>
      this.#db.transaction(() => {
        for (const task of moved) {
          try {
            applyChange(this.#tasks, task, change, origin);
          } catch (error) {
            throw error instanceof RpcError
              ? new TaskError(`${task.key}: ${error.message}`)
              : error;
          }
        }
      }),
    );
    const after = this.#tasks.list();
    const was = new Map(before.map((t) => [t.id, t]));
    const changed = after.filter((t) => !sameValue(was.get(t.id), t));
    const changes = taskDiffs(before, after, new Set(ids));
    const copies = after.filter((t) => !was.has(t.id)).map((t) => t.id);
    if (changes.length === 0 && copies.length === 0)
      return { changed, undo: null };
    const undo = randomUUID();
    this.#undos.set(undo, { changes, copies });
    for (const old of this.#undos.keys()) {
      if (this.#undos.size <= KEPT_UNDOS) break;
      this.#undos.delete(old);
    }
    return { changed, undo };
  }

  /**
   * Takes back change `undo`: each field it set that still holds what it
   * set. A change can be undone once.
   */
  undo(undo: string, origin?: unknown): void {
    const restore = this.#undos.get(undo);
    if (!restore)
      throw new TaskError(
        'That change can no longer be undone. Change the tasks back by hand.',
      );
    restoreTasks({ db: this.#db, tasks: this.#tasks }, { ...restore, origin });
    this.#undos.delete(undo);
  }

  /** Moves every task in `ids`, and the tasks inside them, to the trash. */
  delete(ids: readonly string[], origin?: unknown): Trashed {
    const targets = this.#targets(this.#tasks.list(), ids);
    return this.#tasks.trash.put(
      targets.map((task) => task.id),
      origin,
    );
  }

  /** The tasks named, in board order; one that doesn't exist refuses them all. */
  #targets(all: readonly Task[], ids: readonly string[]): Task[] {
    const wanted = new Set(ids);
    const found = all.filter((task) => wanted.has(task.id));
    if (found.length < wanted.size)
      throw new TaskError(
        'A task was deleted meanwhile. Select the tasks again.',
      );
    const rank = (task: Task) => TASK_STATUSES.indexOf(task.status);
    return found.sort((a, b) => rank(a) - rank(b) || a.position - b.position);
  }
}

function applyChange(
  tasks: TaskStore,
  task: Task,
  change: BulkTaskChange,
  origin: unknown,
): void {
  switch (change.field) {
    case 'status':
      if (task.status !== change.status)
        tasks.move(
          task.id,
          { status: change.status, subtasks: 'open' },
          origin,
        );
      return;
    case 'priority':
      tasks.setFields(task.id, { priority: change.priority }, origin);
      return;
    case 'dueDate':
      tasks.setFields(task.id, { dueDate: change.dueDate }, origin);
      return;
    case 'project':
      tasks.setFields(task.id, { projectId: change.projectId }, origin);
      return;
    case 'today':
      // One chosen for that day already keeps its place.
      if (!change.on) tasks.today.leave([task.id], origin);
      else if (!task.today || task.today.day < change.day)
        tasks.today.plan([task.id], change, origin);
      return;
    case 'label': {
      // Read again: a parent's change may have reached it.
      const labels = tasks.get(task.id).labels;
      const has = labels.includes(change.labelId);
      if (has === change.on) return;
      if (change.on && labels.length >= MAX_TASK_LABELS)
        throw new TaskError(`has ${MAX_TASK_LABELS} labels already.`);
      tasks.setFields(
        task.id,
        {
          labels: change.on
            ? [...labels, change.labelId]
            : labels.filter((id) => id !== change.labelId),
        },
        origin,
      );
      return;
    }
  }
}
