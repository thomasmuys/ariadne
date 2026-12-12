import {
  PropertyValue,
  propertyValueProblem,
  TaskKind,
  TaskPriority,
  TaskRepeat,
  TaskStatus,
  POSITION_STEP,
  TASK_STATUSES,
} from '@ariadne/contracts';
import { and, eq, inArray, isNull, max, notInArray } from 'drizzle-orm';
import { z } from 'zod';
import { properties, taskPropertyValues } from '../db/databases-schema.ts';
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
import { countBelow, moveTask } from './store/move.ts';
import { checkPlacement } from './store/placement.ts';
import { taskFields } from './store/field-values.ts';
import { TaskError, type TaskRow, type Tx } from './store/rows.ts';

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
  /** Its place among the other tasks in its status, from 0. */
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
  todayOn: z.string().nullable().default(null),
  todayPosition: z.number().int().nullable().default(null),
  fromRun: z.string().nullable().default(null),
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
      // A database row's shapes since #1162; a day kept before as text
      // comes back as a date.
      value: PropertyValue,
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
    // Each with its place in its status as `position`; see `placeInColumns`.
    tasks: list.flatMap((id) => {
      const row = byId.get(id);
      if (!row) return [];
      return [
        { ...row, position: countBelow(tx, row.status, id, row.position) },
      ];
    }),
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
      .from(taskPropertyValues)
      .where(inArray(taskPropertyValues.taskId, list))
      .all()
      // Snapshots name the property `fieldId`, as those kept before #932 do.
      .map(({ taskId, propertyId, value }) => ({
        taskId,
        fieldId: propertyId,
        value,
      })),
    runs: tx
      .select({ id: agentRuns.id, taskId: agentRuns.taskId })
      .from(agentRuns)
      .where(inArray(agentRuns.taskId, list))
      .all()
      .flatMap(({ id, taskId }) => (taskId ? [{ id, taskId }] : [])),
  };
}

const exists = (
  tx: Tx,
  table: typeof projects | typeof sprints | typeof agentRuns,
  id: string,
) =>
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
    fromRun:
      row.fromRun !== null && exists(tx, agentRuns, row.fromRun)
        ? row.fromRun
        : null,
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
  const values = snapshot.values.flatMap((value) => valueToRestore(tx, value));
  if (values.length > 0) tx.insert(taskPropertyValues).values(values).run();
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
 * A kept value as it goes back, if its property still exists, in its
 * task's project, and still takes it (a choice removed meanwhile does not
 * come back). A day kept as text before #1162 comes back as a date.
 */
function valueToRestore(
  tx: Tx,
  { taskId, fieldId, value }: TrashSnapshot['values'][number],
): { taskId: string; propertyId: string; value: PropertyValue }[] {
  const property = tx
    .select()
    .from(properties)
    .where(and(eq(properties.id, fieldId), taskFields))
    .get();
  if (!property) return [];
  const task = tx
    .select({ projectId: tasks.projectId })
    .from(tasks)
    .where(eq(tasks.id, taskId))
    .get();
  const back =
    property.type === 'date' && typeof value === 'string'
      ? { start: value }
      : value;
  const fits =
    task?.projectId === property.projectId &&
    propertyValueProblem(property, back) === undefined;
  return fits ? [{ taskId, propertyId: fieldId, value: back }] : [];
}

/**
 * Puts restored tasks back at their old places in their statuses, lowest
 * first. A snapshot keeps each task's place among the others in its status,
 * not its position: positions shift when tasks are spread out.
 */
function placeInColumns(tx: Tx, restored: readonly TaskRow[]): void {
  for (const status of TASK_STATUSES) {
    const returning = restored
      .filter((row) => row.status === status)
      .sort((a, b) => a.position - b.position);
    if (returning.length === 0) continue;
    // First after every task there, in their order, then each to its place.
    const last = tx
      .select({ value: max(tasks.position) })
      .from(tasks)
      .where(
        and(
          eq(tasks.status, status),
          notInArray(
            tasks.id,
            returning.map((row) => row.id),
          ),
        ),
      )
      .get()?.value;
    returning.forEach((row, at) => {
      tx.update(tasks)
        .set({ position: (last ?? 0) + (at + 1) * POSITION_STEP })
        .where(eq(tasks.id, row.id))
        .run();
    });
    for (const row of returning)
      moveTask(tx, row.id, { status, index: row.position });
  }
}
