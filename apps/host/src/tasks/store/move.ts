import {
  descendantsOf,
  placeAt,
  positionBetween,
  type SubtasksOnDone,
  type TaskStatus,
} from '@ariadne/contracts';
import { and, asc, count, desc, eq, inArray, lt, max, ne } from 'drizzle-orm';
import { tasks } from '../../db/schema.ts';
import { column, nodes, requireTask } from './queries.ts';
import { boardOrder, now, type TaskRow, type Tx } from './rows.ts';

/** Where `TaskStore.move` sends a task. */
export interface TaskMove {
  status: TaskStatus;
  /**
   * Its place among the other tasks in `status`; past the end means the
   * end. Left out, it goes to the end of a new status, or stays where it is
   * in its own.
   */
  index?: number | undefined;
  /** Moving to Done: `done` also finishes every open task inside it. */
  subtasks?: SubtasksOnDone | undefined;
}

/**
 * Moves task `id`. It takes a position between its new neighbours, so
 * usually no other task changes. Returns every row whose status or position
 * changed.
 */
export function moveTask(tx: Tx, id: string, to: TaskMove): TaskRow[] {
  const task = requireTask(tx, id);
  const changed = new Map<string, TaskRow>();
  const index =
    to.index ??
    (to.status === task.status ? undefined : Number.MAX_SAFE_INTEGER);
  if (index !== undefined)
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

/**
 * Where a new task goes at the end of `status`. Should the end run out of
 * room, the column is spread out first.
 */
export function endPosition(tx: Tx, status: TaskStatus): number {
  const last = tx
    .select({ value: max(tasks.position) })
    .from(tasks)
    .where(eq(tasks.status, status))
    .get()?.value;
  return (
    positionBetween(last ?? undefined, undefined) ??
    spread(tx, new Map(), { status, id: undefined, index: Infinity })
  );
}

/** Moves one task, noting every row that changed. */
function place(
  tx: Tx,
  changed: Map<string, TaskRow>,
  { task, status, index }: { task: TaskRow; status: TaskStatus; index: number },
): void {
  const id = task.id;
  const [before, after] = neighbours(tx, status, id, index);
  const stays =
    task.status === status &&
    (!before || before.position < task.position) &&
    (!after || task.position < after.position);
  if (stays) return;
  const position =
    positionBetween(before?.position, after?.position) ??
    spread(tx, changed, { status, id, index });
  write(tx, changed, { task, status, position });
}

/**
 * Makes room at `index` among the tasks in `status` other than `id`, moving
 * as few as `placeAt` needs, and returns the position there.
 */
function spread(
  tx: Tx,
  changed: Map<string, TaskRow>,
  {
    status,
    id,
    index,
  }: { status: TaskStatus; id: string | undefined; index: number },
): number {
  const others = column(tx, status).filter((row) => row.id !== id);
  const { position, shifted } = placeAt(others, index);
  for (const row of others) {
    const moved = shifted.get(row.id);
    if (moved === undefined) continue;
    const updatedAt = now();
    tx.update(tasks)
      .set({ position: moved, updatedAt })
      .where(eq(tasks.id, row.id))
      .run();
    changed.set(row.id, { ...row, position: moved, updatedAt });
  }
  return position;
}

/** Gives `task` its new status and position. */
function write(
  tx: Tx,
  changed: Map<string, TaskRow>,
  {
    task,
    status,
    position,
  }: { task: TaskRow; status: TaskStatus; position: number },
): void {
  const updatedAt = now();
  // It is done from this moment, unless it already was.
  const doneAt =
    status !== 'done' ? null : task.status === 'done' ? task.doneAt : updatedAt;
  tx.update(tasks)
    .set({ status, position, doneAt, updatedAt })
    .where(eq(tasks.id, task.id))
    .run();
  changed.set(task.id, { ...task, status, position, doneAt, updatedAt });
}

/**
 * The tasks just before and just after `index` among the tasks in `status`
 * other than `id`; either is missing at an end of the column.
 */
function neighbours(
  tx: Tx,
  status: TaskStatus,
  id: string,
  index: number,
): [TaskRow | undefined, TaskRow | undefined] {
  const others = and(eq(tasks.status, status), ne(tasks.id, id));
  const query = () => tx.select().from(tasks).where(others);
  if (index <= 0) {
    const [first] = query().orderBy(asc(tasks.position)).limit(1).all();
    return [undefined, first];
  }
  const [before, after] = query()
    .orderBy(asc(tasks.position))
    .limit(2)
    .offset(index - 1)
    .all();
  if (before) return [before, after];
  // Past the end.
  const [last] = query().orderBy(desc(tasks.position)).limit(1).all();
  return [last, undefined];
}

/** How many tasks in `status`, other than `id`, sit before `position`. */
export function countBelow(
  tx: Tx,
  status: TaskStatus,
  id: string,
  position: number,
): number {
  const row = tx
    .select({ n: count() })
    .from(tasks)
    .where(
      and(
        eq(tasks.status, status),
        ne(tasks.id, id),
        lt(tasks.position, position),
      ),
    )
    .get();
  return row?.n ?? 0;
}
