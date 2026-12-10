import {
  fieldValueProblem,
  TaskKind,
  TaskPriority,
  TaskRepeat,
  TaskStatus,
  TASK_STATUSES,
} from '@ariadne/contracts';
import { and, asc, eq, inArray, isNull } from 'drizzle-orm';
import { z } from 'zod';
import { customFields, taskFieldValues } from '../db/custom-fields-schema.ts';
import {
  agentRuns,
  projects,
  sprints,
  taskBlocks,
  taskDocs,
  taskLabelLinks,
  taskLabels,
  tasks,
  timeEntries,
} from '../db/schema.ts';
import { setBlock } from './store/blocks.ts';
import { checkPlacement } from './store/placement.ts';
import { now, TaskError, type TaskRow, type Tx } from './store/rows.ts';

/*
 * What a deleted task leaves in the trash: its rows and those of the tasks
 * inside it, with everything that hangs off them, so restoring brings back
 * the same tasks rather than copies. Links to things that are gone by then
 * (a label, a custom field, the other side of a blocking link) stay gone.
 */

// Snapshots are stored for 30 days: a field added here later needs a
// `.default()` or `.optional()`, or older snapshots no longer parse and their
// tasks can't be restored.
const TaskRowShape = z.object({
  id: z.string(),
  number: z.number().int(),
  title: z.string(),
  status: TaskStatus,
  position: z.number().int(),
  priority: TaskPriority,
  dueDate: z.string().nullable(),
  kind: TaskKind,
  parentId: z.string().nullable(),
  doneAt: z.string().nullable(),
  projectId: z.string().nullable(),
  sprintId: z.string().nullable(),
  repeat: TaskRepeat.nullable(),
  remindAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
}) satisfies z.ZodType<TaskRow>;

export const TrashSnapshot = z.object({
  /** The task first, then the tasks inside it, each after its parent. */
  tasks: z.array(TaskRowShape).min(1),
  /** Each description's Yjs state, in base64. */
  docs: z.array(z.object({ taskId: z.string(), state: z.string() })),
  labels: z.array(z.object({ taskId: z.string(), labelId: z.string() })),
  blocks: z.array(z.object({ blockedId: z.string(), blockerId: z.string() })),
  times: z.array(
    z.object({
      id: z.string(),
      taskId: z.string(),
      startedAt: z.string(),
      endedAt: z.string().nullable(),
    }),
  ),
  values: z.array(
    z.object({
      taskId: z.string(),
      fieldId: z.string(),
      value: z.union([z.string(), z.number()]),
    }),
  ),
  /** Agent runs started from these tasks. */
  runs: z.array(z.object({ id: z.string(), taskId: z.string() })),
});
export type TrashSnapshot = z.infer<typeof TrashSnapshot>;

/**
 * Everything about tasks `ids` (a task first, then those inside it, each
 * after its parent). A timer still running on one stops at `at`.
 */
export function takeSnapshot(
  tx: Tx,
  ids: readonly string[],
  at: string,
): TrashSnapshot {
  const list = [...ids];
  const rows = tx.select().from(tasks).where(inArray(tasks.id, list)).all();
  const byId = new Map(rows.map((row) => [row.id, row]));
  return {
    tasks: list.flatMap((id) => byId.get(id) ?? []),
    docs: tx
      .select()
      .from(taskDocs)
      .where(inArray(taskDocs.taskId, list))
      .all()
      .map(({ taskId, state }) => ({
        taskId,
        state: Buffer.from(state).toString('base64'),
      })),
    labels: tx
      .select()
      .from(taskLabelLinks)
      .where(inArray(taskLabelLinks.taskId, list))
      .all(),
    blocks: [
      ...tx
        .select()
        .from(taskBlocks)
        .where(inArray(taskBlocks.blockedId, list))
        .all(),
      // Links between two of these tasks are listed once, above.
      ...tx
        .select()
        .from(taskBlocks)
        .where(inArray(taskBlocks.blockerId, list))
        .all()
        .filter((link) => !byId.has(link.blockedId)),
    ],
    times: tx
      .select()
      .from(timeEntries)
      .where(inArray(timeEntries.taskId, list))
      .all()
      .map((entry) => ({ ...entry, endedAt: entry.endedAt ?? at })),
    values: tx
      .select()
      .from(taskFieldValues)
      .where(inArray(taskFieldValues.taskId, list))
      .all(),
    runs: tx
      .select({ id: agentRuns.id, taskId: agentRuns.taskId })
      .from(agentRuns)
      .where(inArray(agentRuns.taskId, list))
      .all()
      .flatMap(({ id, taskId }) => (taskId ? [{ id, taskId }] : [])),
  };
}

const exists = (tx: Tx, table: typeof projects | typeof sprints, id: string) =>
  tx.select({ id: table.id }).from(table).where(eq(table.id, id)).get() !==
  undefined;

/**
 * Where a restored task goes: under its old parent while that still exists
 * and still takes it, else at the top level of its old project, or of no
 * project once that is gone too.
 */
function placeOf(tx: Tx, root: TaskRow) {
  const parent =
    root.parentId === null
      ? undefined
      : tx.select().from(tasks).where(eq(tasks.id, root.parentId)).get();
  if (parent) return { parentId: parent.id, projectId: parent.projectId };
  const projectId =
    root.projectId !== null && exists(tx, projects, root.projectId)
      ? root.projectId
      : null;
  return { parentId: null, projectId };
}

/**
 * Puts the tasks of `snapshots` back, inside the caller's transaction, and
 * returns their ids. Tasks that were side by side in a status land side by
 * side again, so several deleted together come back in their old order.
 */
export function restoreSnapshots(
  tx: Tx,
  snapshots: readonly TrashSnapshot[],
): string[] {
  const restored: TaskRow[] = [];
  for (const snapshot of snapshots) {
    restored.push(...insertTasks(tx, snapshot));
  }
  const ids = new Set(restored.map((row) => row.id));
  for (const snapshot of snapshots) insertRest(tx, snapshot, ids);
  placeInColumns(tx, restored);
  return [...ids];
}

/** Inserts a snapshot's task rows and descriptions; returns the rows. */
function insertTasks(tx: Tx, snapshot: TrashSnapshot): TaskRow[] {
  const [root, ...inside] = snapshot.tasks;
  if (!root) return [];
  const place = placeOf(tx, root);
  const sprint = (id: string | null) =>
    id !== null && exists(tx, sprints, id) ? id : null;
  const rows: TaskRow[] = [root, ...inside].map((row) => ({
    ...row,
    projectId: place.projectId,
    sprintId: sprint(row.sprintId),
  }));
  // The parent only once every task inside is back, so the depth check
  // sees them.
  for (const row of rows)
    tx.insert(tasks)
      .values(row.id === root.id ? { ...row, parentId: null } : row)
      .run();
  if (place.parentId !== null) {
    try {
      checkPlacement(tx, root.id, {
        kind: root.kind,
        parentId: place.parentId,
      });
      tx.update(tasks)
        .set({ parentId: place.parentId })
        .where(eq(tasks.id, root.id))
        .run();
    } catch (error) {
      // The parent no longer takes it (it became a subtask meanwhile):
      // it stays at the top level of the parent's project.
      if (!(error instanceof TaskError)) throw error;
    }
  }
  for (const doc of snapshot.docs)
    tx.insert(taskDocs)
      .values({ taskId: doc.taskId, state: Buffer.from(doc.state, 'base64') })
      .run();
  return rows;
}

/**
 * Labels, custom field values, time entries, runs and blocking links of a
 * snapshot whose tasks are back (`restored`), where they still apply.
 */
function insertRest(
  tx: Tx,
  snapshot: TrashSnapshot,
  restored: ReadonlySet<string>,
): void {
  const labelIds = new Set(
    tx
      .select({ id: taskLabels.id })
      .from(taskLabels)
      .all()
      .map((row) => row.id),
  );
  const labels = snapshot.labels.filter((link) => labelIds.has(link.labelId));
  if (labels.length > 0) tx.insert(taskLabelLinks).values(labels).run();
  const values = snapshot.values.filter((value) => fieldApplies(tx, value));
  if (values.length > 0) tx.insert(taskFieldValues).values(values).run();
  if (snapshot.times.length > 0)
    tx.insert(timeEntries).values(snapshot.times).run();
  for (const run of snapshot.runs)
    tx.update(agentRuns)
      .set({ taskId: run.taskId })
      .where(and(eq(agentRuns.id, run.id), isNull(agentRuns.taskId)))
      .run();
  const live = (id: string) =>
    restored.has(id) ||
    tx.select({ id: tasks.id }).from(tasks).where(eq(tasks.id, id)).get() !==
      undefined;
  for (const link of snapshot.blocks) {
    if (!live(link.blockedId) || !live(link.blockerId)) continue;
    try {
      setBlock(tx, link, true);
    } catch (error) {
      // Links made while it was away would close a loop: theirs stay.
      if (!(error instanceof TaskError)) throw error;
    }
  }
}

/**
 * Whether a field value's field still exists, in its task's project, and
 * still takes it (a choice removed meanwhile does not come back).
 */
function fieldApplies(tx: Tx, value: TrashSnapshot['values'][number]): boolean {
  const field = tx
    .select({
      projectId: customFields.projectId,
      name: customFields.name,
      type: customFields.type,
      choices: customFields.choices,
    })
    .from(customFields)
    .where(eq(customFields.id, value.fieldId))
    .get();
  if (!field) return false;
  const task = tx
    .select({ projectId: tasks.projectId })
    .from(tasks)
    .where(eq(tasks.id, value.taskId))
    .get();
  return (
    task?.projectId === field.projectId &&
    fieldValueProblem(field, value.value) === undefined
  );
}

/**
 * Puts restored tasks back at their old places in their statuses, lowest
 * first, between the tasks there now, and numbers each status again.
 */
function placeInColumns(tx: Tx, restored: readonly TaskRow[]): void {
  const back = new Set(restored.map((row) => row.id));
  for (const status of TASK_STATUSES) {
    const returning = restored
      .filter((row) => row.status === status)
      .sort((a, b) => a.position - b.position);
    if (returning.length === 0) continue;
    const order = tx
      .select({ id: tasks.id, position: tasks.position })
      .from(tasks)
      .where(eq(tasks.status, status))
      .orderBy(asc(tasks.position))
      .all()
      .filter((row) => !back.has(row.id));
    for (const row of returning)
      order.splice(Math.min(row.position, order.length), 0, {
        id: row.id,
        position: -1,
      });
    order.forEach((row, position) => {
      if (row.position === position) return;
      tx.update(tasks)
        .set({ position, updatedAt: now() })
        .where(eq(tasks.id, row.id))
        .run();
    });
  }
}
