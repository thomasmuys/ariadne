import {
  descendantsOf,
  insideAny,
  TASK_STATUSES,
  TRASH_DAYS,
  type Task,
  type TrashedTask,
} from '@ariadne/contracts';
import { asc, desc, eq, inArray, lt, type SQL } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { tasks } from '../db/schema.ts';
import { taskTrash } from '../db/task-trash-schema.ts';
import { purgeHourly, trashCutoff } from '../trash-purge.ts';
import { loadTasks } from './store/load.ts';
import { closeGap, nodes, requireTask } from './store/queries.ts';
import { boardOrder, now, TaskError } from './store/rows.ts';
import {
  restoreSnapshots,
  takeSnapshot,
  TrashSnapshot,
} from './trash-snapshot.ts';

type TrashRow = Omit<typeof taskTrash.$inferSelect, 'taskIds' | 'snapshot'>;

/** What moving tasks to the trash did. */
export interface Trashed {
  /** Every task that left the list: those named and the tasks inside them. */
  deleted: string[];
  /** The trash entries made: the tasks named that were not inside another. */
  trashed: string[];
}

/**
 * The task trash: deleted tasks and the tasks inside them, kept with their
 * descriptions, labels, fields, links and time until restored or deleted
 * for good (by the user, or after TRASH_DAYS). While there they are out of
 * the `tasks` table, so nothing else sees them.
 */
export class TaskTrash {
  #db: WorkspaceDb;
  /** Tells listeners the tasks or the trash changed. */
  #changed: (origin: unknown) => void;

  constructor(db: WorkspaceDb, changed: (origin: unknown) => void) {
    this.#db = db;
    this.#changed = changed;
  }

  /**
   * Moves tasks `ids` and every task inside them to the trash, all or
   * nothing. A task inside another one named goes with that one.
   */
  put(ids: readonly string[], origin?: unknown): Trashed {
    const result = this.#db.transaction((tx) => {
      for (const id of ids) requireTask(tx, id);
      const all = nodes(tx);
      const named = new Set(ids);
      const roots = ids.filter((id) => !insideAny(all, id, named));
      const groups = roots.map((id) => [
        id,
        ...descendantsOf(all, id).map((node) => node.id),
      ]);
      const trashedAt = now();
      // Every snapshot before any delete, so each keeps its old place.
      const snapshots = groups.map((group) =>
        takeSnapshot(tx, group, trashedAt),
      );
      snapshots.forEach((snapshot, at) => {
        const [root] = snapshot.tasks;
        if (!root) return;
        tx.insert(taskTrash)
          .values({
            id: root.id,
            number: root.number,
            title: root.title,
            projectId: root.projectId,
            trashedAt,
            subtasks: snapshot.tasks.length - 1,
            taskIds: groups[at] ?? [root.id],
            snapshot,
          })
          .run();
      });
      const deleted = groups.flat();
      tx.delete(tasks).where(inArray(tasks.id, deleted)).run();
      for (const status of TASK_STATUSES) closeGap(tx, status);
      return { deleted, trashed: roots };
    });
    this.#changed(origin);
    return result;
  }

  /** The tasks in the trash, most recently trashed first. */
  list(): TrashedTask[] {
    // Not the snapshots: this runs whenever tasks change.
    return this.#db
      .select({
        id: taskTrash.id,
        number: taskTrash.number,
        title: taskTrash.title,
        projectId: taskTrash.projectId,
        trashedAt: taskTrash.trashedAt,
        subtasks: taskTrash.subtasks,
      })
      .from(taskTrash)
      .orderBy(desc(taskTrash.trashedAt), asc(taskTrash.number))
      .all()
      .map(toTrashed);
  }

  /**
   * Puts trashed tasks `ids` and the tasks inside them back, all or
   * nothing. Returns the restored tasks in board order.
   */
  untrash(ids: readonly string[], origin?: unknown): Task[] {
    const restored = this.#db.transaction((tx) => {
      const rows = tx
        .select()
        .from(taskTrash)
        .where(inArray(taskTrash.id, [...ids]))
        .all();
      if (rows.length < ids.length)
        throw new TaskError(
          ids.length === 1
            ? 'That task is no longer in the trash.'
            : 'Some of these tasks are no longer in the trash.',
        );
      const back = restoreSnapshots(
        tx,
        rows.map((row) => TrashSnapshot.parse(row.snapshot)),
      );
      tx.delete(taskTrash)
        .where(inArray(taskTrash.id, [...ids]))
        .run();
      const taskRows = tx
        .select()
        .from(tasks)
        .where(inArray(tasks.id, back))
        .all()
        .sort(boardOrder);
      return loadTasks(tx, taskRows);
    });
    this.#changed(origin);
    return restored;
  }

  /** Deletes a trashed task and the tasks inside it for good. */
  deleteForever(id: string, origin?: unknown): string[] {
    const deleted = this.#remove(eq(taskTrash.id, id), origin);
    if (deleted.length === 0)
      throw new TaskError('That task is no longer in the trash.');
    return deleted;
  }

  /**
   * Deletes for good the trashed tasks `ids` (those the user saw) and the
   * tasks inside them. Ids no longer in the trash are skipped.
   */
  empty(ids: readonly string[], origin?: unknown): string[] {
    if (ids.length === 0) return [];
    return this.#remove(inArray(taskTrash.id, [...ids]), origin);
  }

  /**
   * Deletes for good the tasks that went to the trash more than `days` days
   * before `at`. Returns the ids deleted.
   */
  purgeExpired(at = new Date(), days = TRASH_DAYS): string[] {
    return this.#remove(lt(taskTrash.trashedAt, trashCutoff(at, days)));
  }

  /** Deletes expired tasks now and then hourly. Returns a stop function. */
  purgeHourly(): () => void {
    return purgeHourly(() => this.purgeExpired(), 'trashed tasks');
  }

  #remove(where: SQL, origin?: unknown): string[] {
    const removed = this.#db
      .delete(taskTrash)
      .where(where)
      .returning({ taskIds: taskTrash.taskIds })
      .all();
    if (removed.length > 0) this.#changed(origin);
    return removed.flatMap((row) => row.taskIds);
  }
}

function toTrashed(row: TrashRow): TrashedTask {
  return {
    id: row.id,
    key: `T-${row.number}`,
    title: row.title,
    projectId: row.projectId,
    trashedAt: row.trashedAt,
    subtasks: row.subtasks,
  };
}
