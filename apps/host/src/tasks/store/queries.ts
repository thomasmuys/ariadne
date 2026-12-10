import type { TaskNode, TaskStatus } from '@ariadne/contracts';
import { asc, count, eq, inArray } from 'drizzle-orm';
import {
  projects,
  taskLabelLinks,
  taskLabels,
  tasks,
  workspaceMeta,
} from '../../db/schema.ts';
import { byName, now, TaskError, type TaskRow, type Tx } from './rows.ts';

const NEXT_NUMBER_KEY = 'next_task_number';

export function requireTask(tx: Tx, id: string): TaskRow {
  const row = tx.select().from(tasks).where(eq(tasks.id, id)).get();
  if (!row) throw new TaskError('Task not found');
  return row;
}

/** Throws unless project `id` exists; null (no project) always does. */
export function requireProject(tx: Tx, id: string | null): void {
  if (id === null) return;
  const row = tx
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.id, id))
    .get();
  if (!row) throw new TaskError('Project not found');
}

/** The tasks with `status`, in order. */
export function column(tx: Tx, status: TaskStatus): TaskRow[] {
  return tx
    .select()
    .from(tasks)
    .where(eq(tasks.status, status))
    .orderBy(asc(tasks.position))
    .all();
}

/** How many tasks have `status`: the position at the end of its column. */
export function columnLength(tx: Tx, status: TaskStatus): number {
  return (
    tx.select({ n: count() }).from(tasks).where(eq(tasks.status, status)).get()
      ?.n ?? 0
  );
}

/** Numbers the tasks in `status` from 0 again, after some left it. */
export function closeGap(tx: Tx, status: TaskStatus): void {
  column(tx, status).forEach((row, position) => {
    if (row.position === position) return;
    tx.update(tasks)
      .set({ position, updatedAt: now() })
      .where(eq(tasks.id, row.id))
      .run();
  });
}

/** Every task's place in the hierarchy. */
export function nodes(tx: Tx): TaskNode[] {
  return tx
    .select({
      id: tasks.id,
      number: tasks.number,
      kind: tasks.kind,
      parentId: tasks.parentId,
    })
    .from(tasks)
    .all()
    .map(({ number, ...node }) => ({ ...node, key: `T-${number}` }));
}

/** Label ids per task (all tasks, or just `ids`), each by label name. */
export function labelsOf(
  tx: Tx,
  ids?: readonly string[],
): Map<string, string[]> {
  const query = tx
    .select({
      taskId: taskLabelLinks.taskId,
      labelId: taskLabels.id,
      name: taskLabels.name,
    })
    .from(taskLabelLinks)
    .innerJoin(taskLabels, eq(taskLabels.id, taskLabelLinks.labelId));
  const rows = (
    ids ? query.where(inArray(taskLabelLinks.taskId, [...ids])) : query
  )
    .all()
    .sort(byName);
  const map = new Map<string, string[]>();
  for (const row of rows) {
    const list = map.get(row.taskId);
    if (list) list.push(row.labelId);
    else map.set(row.taskId, [row.labelId]);
  }
  return map;
}

/**
 * Gives task `id` exactly the labels `wanted`, each of which must exist.
 * Returns whether its labels changed.
 */
export function replaceLabels(
  tx: Tx,
  id: string,
  wanted: readonly string[],
): boolean {
  const unique = [...new Set(wanted)];
  const had = labelsOf(tx, [id]).get(id) ?? [];
  const changed =
    unique.length !== had.length ||
    unique.some((label) => !had.includes(label));
  if (!changed) return false;
  if (unique.length > 0) {
    const found = tx
      .select({ id: taskLabels.id })
      .from(taskLabels)
      .where(inArray(taskLabels.id, unique))
      .all();
    if (found.length !== unique.length) throw new TaskError('Label not found');
  }
  tx.delete(taskLabelLinks).where(eq(taskLabelLinks.taskId, id)).run();
  if (unique.length > 0) {
    tx.insert(taskLabelLinks)
      .values(unique.map((labelId) => ({ taskId: id, labelId })))
      .run();
  }
  return true;
}

/** The next task number. Kept in a counter, so a deleted key never returns. */
export function takeNumber(tx: Tx): number {
  const stored = tx
    .select({ value: workspaceMeta.value })
    .from(workspaceMeta)
    .where(eq(workspaceMeta.key, NEXT_NUMBER_KEY))
    .get();
  const number = stored ? Number(stored.value) : 1;
  tx.insert(workspaceMeta)
    .values({ key: NEXT_NUMBER_KEY, value: String(number + 1) })
    .onConflictDoUpdate({
      target: workspaceMeta.key,
      set: { value: String(number + 1) },
    })
    .run();
  return number;
}
