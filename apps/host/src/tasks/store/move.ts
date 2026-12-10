import {
  descendantsOf,
  type SubtasksOnDone,
  type TaskStatus,
} from '@ariadne/contracts';
import { eq, inArray } from 'drizzle-orm';
import { tasks } from '../../db/schema.ts';
import { column, nodes, requireTask } from './queries.ts';
import { boardOrder, now, type TaskRow, type Tx } from './rows.ts';

/** Where `TaskStore.move` sends a task. */
export interface TaskMove {
  status: TaskStatus;
  /**
   * Its place in `status`; past the end means the end. Left out, it goes to
   * the end of a new status, or stays where it is in its own.
   */
  index?: number | undefined;
  /** Moving to Done: `done` also finishes every open task inside it. */
  subtasks?: SubtasksOnDone | undefined;
}

/**
 * Moves task `id`, renumbering the column it left and the one it joined.
 * Returns every row whose status or position changed.
 */
export function moveTask(tx: Tx, id: string, to: TaskMove): TaskRow[] {
  const task = requireTask(tx, id);
  const changed = new Map<string, TaskRow>();
  const index =
    to.index ??
    (to.status === task.status ? task.position : Number.MAX_SAFE_INTEGER);
  place(tx, changed, { task, status: to.status, index });
  if (to.status === 'done' && to.subtasks === 'done') {
    const inside = descendantsOf(nodes(tx), id).map((node) => node.id);
    const open = tx
      .select()
      .from(tasks)
      .where(inArray(tasks.id, inside))
      .all()
      .filter((row) => row.status !== 'done')
      .sort(boardOrder);
    for (const row of open) {
      place(tx, changed, {
        task: requireTask(tx, row.id),
        status: 'done',
        index: Number.MAX_SAFE_INTEGER,
      });
    }
  }
  return [...changed.values()];
}

/** Moves one task, noting every row that changed. */
function place(
  tx: Tx,
  changed: Map<string, TaskRow>,
  { task, status, index }: { task: TaskRow; status: TaskStatus; index: number },
): void {
  const id = task.id;
  const target = column(tx, status).filter((row) => row.id !== id);
  target.splice(Math.min(index, target.length), 0, { ...task, status });
  const renumber = (rows: TaskRow[], at: TaskStatus) => {
    rows.forEach((row, position) => {
      // The moved task is compared with where it was, not where it goes.
      const was = row.id === id ? task : row;
      if (was.position === position && was.status === at) return;
      const updatedAt = now();
      // Only the moved task changes status; it is done from this moment.
      const doneAt =
        at !== 'done' ? null : was.status === 'done' ? was.doneAt : updatedAt;
      tx.update(tasks)
        .set({ status: at, position, doneAt, updatedAt })
        .where(eq(tasks.id, row.id))
        .run();
      changed.set(row.id, { ...row, status: at, position, doneAt, updatedAt });
    });
  };
  if (task.status !== status) {
    renumber(
      column(tx, task.status).filter((row) => row.id !== id),
      task.status,
    );
  }
  renumber(target, status);
}
