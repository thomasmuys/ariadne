import { descendantsOf } from '@ariadne/contracts';
import { eq, inArray, or } from 'drizzle-orm';
import { taskPropertyValues } from '../../db/databases-schema.ts';
import { taskBlocks, taskLabelLinks, tasks } from '../../db/schema.ts';
import { nodes } from '../store/queries.ts';
import type { Tx } from '../store/rows.ts';

/** The fields of a change that reach beyond the task itself. */
export interface FieldsReach {
  projectId?: string | null | undefined;
  parentId?: string | null | undefined;
  sprintId?: string | null | undefined;
  blockedBy?: readonly string[] | undefined;
  blocks?: readonly string[] | undefined;
}

/** The tasks inside task `id`, at any depth. */
export function insideOf(tx: Tx, id: string): string[] {
  return descendantsOf(nodes(tx), id).map((node) => node.id);
}

/**
 * Every task a change to task `id`'s fields can change: the task, the
 * tasks inside it when it moves, and both ends of every blocking link it
 * has or is given. Fields beyond those in `FieldsReach` reach only it.
 */
export function reachOfFields(
  tx: Tx,
  id: string,
  { blockedBy = [], blocks = [], projectId, parentId, sprintId }: FieldsReach,
): string[] {
  // A new place carries the tasks inside along (project, sprint).
  const placement = [projectId, parentId, sprintId].some(
    (value) => value !== undefined,
  );
  const links = tx
    .select()
    .from(taskBlocks)
    .where(or(eq(taskBlocks.blockerId, id), eq(taskBlocks.blockedId, id)))
    .all()
    .flatMap((link) => [link.blockerId, link.blockedId]);
  return [
    id,
    ...(placement ? insideOf(tx, id) : []),
    ...links,
    ...blockedBy,
    ...blocks,
  ];
}

/** The tasks carrying label `labelId`. */
export function labelled(tx: Tx, labelId: string): string[] {
  return tx
    .select({ id: taskLabelLinks.taskId })
    .from(taskLabelLinks)
    .where(eq(taskLabelLinks.labelId, labelId))
    .all()
    .map((row) => row.id);
}

/** The tasks in sprint `sprintId`. */
export function inSprint(tx: Tx, sprintId: string): string[] {
  return tx
    .select({ id: tasks.id })
    .from(tasks)
    .where(eq(tasks.sprintId, sprintId))
    .all()
    .map((row) => row.id);
}

/** The tasks with a value for custom field `fieldId`. */
export function withField(tx: Tx, fieldId: string): string[] {
  return tx
    .select({ id: taskPropertyValues.taskId })
    .from(taskPropertyValues)
    .where(eq(taskPropertyValues.propertyId, fieldId))
    .all()
    .map((row) => row.id);
}

/** The tasks outside `ids` that block or are blocked by one of them. */
export function linkedOutside(tx: Tx, ids: readonly string[]): string[] {
  const inside = new Set(ids);
  return tx
    .select()
    .from(taskBlocks)
    .where(
      or(
        inArray(taskBlocks.blockerId, [...ids]),
        inArray(taskBlocks.blockedId, [...ids]),
      ),
    )
    .all()
    .flatMap((link) => [link.blockerId, link.blockedId])
    .filter((id) => !inside.has(id));
}
