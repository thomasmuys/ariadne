import { descendantsOf, type Sprint, type TaskKind } from '@ariadne/contracts';
import { and, eq, inArray, ne } from 'drizzle-orm';
import { sprints, tasks } from '../../db/schema.ts';
import { nodes, requireTask } from './queries.ts';
import { now, TaskError, type TaskRow, type Tx } from './rows.ts';

export type SprintRow = typeof sprints.$inferSelect;

export const toSprint = ({
  id,
  name,
  startDate,
  endDate,
  closedAt,
}: SprintRow): Sprint => ({ id, name, startDate, endDate, closedAt });

export function requireSprint(tx: Tx, id: string): SprintRow {
  const row = tx.select().from(sprints).where(eq(sprints.id, id)).get();
  if (!row) throw new TaskError('Sprint not found');
  return row;
}

/** Sprint `id`, refused once it is closed. */
export function requireOpenSprint(tx: Tx, id: string): SprintRow {
  const row = requireSprint(tx, id);
  if (row.closedAt !== null) throw new TaskError(`${row.name} is closed.`);
  return row;
}

/**
 * The sprint task `before` ends up in, as a change to its row, once it is
 * `kind`. Only an open sprint takes tasks, and never an epic: an epic spans
 * sprints, so becoming one leaves the sprint. The open tasks inside a task
 * follow it into its new sprint, or back to the backlog.
 */
export function sprintChange(
  tx: Tx,
  before: TaskRow,
  next: { kind: TaskKind; sprintId: string | null | undefined },
): Partial<Pick<TaskRow, 'sprintId'>> {
  if (next.kind === 'epic') {
    if (next.sprintId) {
      throw new TaskError(
        'An epic cannot be in a sprint; put its tasks in one instead.',
      );
    }
    return before.sprintId === null ? {} : { sprintId: null };
  }
  const sprintId = next.sprintId;
  if (sprintId === undefined || sprintId === before.sprintId) return {};
  if (sprintId !== null) requireOpenSprint(tx, sprintId);
  const inside = descendantsOf(nodes(tx), before.id).map((node) => node.id);
  if (inside.length > 0) {
    tx.update(tasks)
      .set({ sprintId, updatedAt: now() })
      .where(and(inArray(tasks.id, inside), ne(tasks.status, 'done')))
      .run();
  }
  return { sprintId };
}

/**
 * The sprint a task placed inside `parentId` joins: its parent's, when that
 * is a task in an open sprint. Subtasks go where their task goes.
 */
export function inheritedSprint(
  tx: Tx,
  parentId: string | null | undefined,
): string | undefined {
  if (!parentId) return undefined;
  const parent = requireTask(tx, parentId);
  if (parent.kind === 'epic' || parent.sprintId === null) return undefined;
  const sprint = requireSprint(tx, parent.sprintId);
  return sprint.closedAt === null ? sprint.id : undefined;
}

/**
 * Takes moved tasks that are no longer done out of a closed sprint, back
 * into the backlog: the closed sprint keeps only what was done in it, and
 * reopened work must show up for planning again.
 */
export function leaveClosedSprints(tx: Tx, rows: TaskRow[]): TaskRow[] {
  return rows.map((row) => {
    if (row.status === 'done' || row.sprintId === null) return row;
    if (requireSprint(tx, row.sprintId).closedAt === null) return row;
    tx.update(tasks).set({ sprintId: null }).where(eq(tasks.id, row.id)).run();
    return { ...row, sprintId: null };
  });
}
