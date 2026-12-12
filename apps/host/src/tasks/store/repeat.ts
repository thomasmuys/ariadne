import { nextDueDate, TaskRepeat, withMonthDay } from '@ariadne/contracts';
import { and, eq, inArray, isNotNull, ne } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { taskPropertyValues } from '../../db/databases-schema.ts';
import { taskDocs, taskLabelLinks, tasks } from '../../db/schema.ts';
import { mirrorTaskValues, type LinkSink } from './field-values.ts';
import { endPosition } from './move.ts';
import { labelsOf, takeNumber } from './queries.ts';
import { now, type TaskRow, type Tx } from './rows.ts';
import { inheritedSprint, requireSprint } from './sprint.ts';

/** The ids of the tasks that repeat and are not done. */
export function openRepeating(tx: Tx): Set<string> {
  const rows = tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(isNotNull(tasks.repeat), ne(tasks.status, 'done')))
    .all();
  return new Set(rows.map((row) => row.id));
}

/**
 * Adds the next copy of every task in `moved` that was open and repeating
 * (`repeating`) and is now done, at the end of To do, due on the repeat's
 * next day after `today`. The copy takes the repeat over, so finishing,
 * reopening and finishing the old one again makes no second copy. Returns
 * `moved` with those tasks' repeat gone, then the copies, and which task
 * each copy repeats.
 */
export function repeatFinished(
  tx: Tx,
  moved: readonly TaskRow[],
  {
    repeating,
    today,
    sink,
  }: { repeating: ReadonlySet<string>; today: string; sink: LinkSink },
): { rows: TaskRow[]; copiedFrom: Map<string, string> } {
  const copiedFrom = new Map<string, string>();
  const finished = moved.filter(
    (row) => row.status === 'done' && repeating.has(row.id),
  );
  if (finished.length === 0) return { rows: [...moved], copiedFrom };
  const copies = finished.flatMap((row) => {
    const copy = copyOf(tx, row, today, sink);
    if (copy) copiedFrom.set(copy.id, row.id);
    return copy ?? [];
  });
  const ids = finished.map((row) => row.id);
  tx.update(tasks).set({ repeat: null }).where(inArray(tasks.id, ids)).run();
  const rows = [
    ...moved.map((row) =>
      ids.includes(row.id) ? { ...row, repeat: null } : row,
    ),
    ...copies,
  ];
  return { rows, copiedFrom };
}

/**
 * Adds the next copy of `row`, with its labels, fields and description. A
 * repeat the database holds in a shape no version wrote makes none.
 */
function copyOf(
  tx: Tx,
  row: TaskRow,
  today: string,
  sink: LinkSink,
): TaskRow | undefined {
  const parsed = TaskRepeat.safeParse(row.repeat);
  if (!parsed.success) {
    console.warn(`[host] ${row.id} has a repeat that cannot be read`);
    return undefined;
  }
  // A monthly repeat keeps the day of the month the first due date had.
  const repeat = withMonthDay(parsed.data, row.dueDate ?? today);
  const at = now();
  const copy: TaskRow = {
    ...row,
    id: randomUUID(),
    number: takeNumber(tx),
    status: 'todo',
    position: endPosition(tx, 'todo'),
    dueDate: nextDueDate(repeat, { dueDate: row.dueDate, doneDay: today }),
    doneAt: null,
    sprintId: copySprint(tx, row),
    repeat,
    // A reminder was about this one; the copy is due another day.
    remindAt: null,
    todayOn: null,
    todayPosition: null,
    createdAt: at,
    updatedAt: at,
  };
  tx.insert(tasks).values(copy).run();
  const labels = labelsOf(tx, [row.id]).get(row.id) ?? [];
  if (labels.length > 0) {
    tx.insert(taskLabelLinks)
      .values(labels.map((labelId) => ({ taskId: copy.id, labelId })))
      .run();
  }
  const values = tx
    .select()
    .from(taskPropertyValues)
    .where(eq(taskPropertyValues.taskId, row.id))
    .all();
  if (values.length > 0) {
    tx.insert(taskPropertyValues)
      .values(values.map((value) => ({ ...value, taskId: copy.id })))
      .run();
    // The other side of a two-way relation links the copy too (#1166).
    const after = Object.fromEntries(
      values.map((v) => [v.propertyId, v.value]),
    );
    mirrorTaskValues(tx, copy.id, { before: {}, after }, sink);
  }
  const doc = tx
    .select({ state: taskDocs.state })
    .from(taskDocs)
    .where(eq(taskDocs.taskId, row.id))
    .get();
  if (doc)
    tx.insert(taskDocs)
      .values({ taskId: copy.id, ...doc })
      .run();
  return copy;
}

/**
 * The sprint the copy goes in: the one the task was in while it is still
 * open, else its parent's, else the backlog. An epic is never in one.
 */
function copySprint(tx: Tx, row: TaskRow): string | null {
  if (row.kind === 'epic') return null;
  if (row.sprintId && requireSprint(tx, row.sprintId).closedAt === null)
    return row.sprintId;
  return inheritedSprint(tx, row.parentId) ?? null;
}
