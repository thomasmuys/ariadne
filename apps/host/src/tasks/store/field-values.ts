import {
  fieldValueProblem,
  type CustomField,
  type CustomFieldValue,
  type FieldValues,
} from '@ariadne/contracts';
import { and, eq, inArray, notInArray } from 'drizzle-orm';
import {
  customFields,
  taskFieldValues,
} from '../../db/custom-fields-schema.ts';
import { TaskError, type Tx } from './rows.ts';

export type FieldRow = typeof customFields.$inferSelect;

export const toField = ({
  id,
  projectId,
  name,
  type,
  choices,
}: FieldRow): CustomField => ({
  id,
  projectId,
  name,
  type,
  choices: choices.map((choice) => ({ ...choice })),
});

export function requireField(tx: Tx, id: string): FieldRow {
  const row = tx
    .select()
    .from(customFields)
    .where(eq(customFields.id, id))
    .get();
  if (!row) throw new TaskError('Custom field not found');
  return row;
}

/** Custom field values per task (all tasks, or just `ids`). */
export function valuesOf(
  tx: Tx,
  ids?: readonly string[],
): Map<string, FieldValues> {
  const query = tx.select().from(taskFieldValues);
  const rows = (
    ids ? query.where(inArray(taskFieldValues.taskId, [...ids])) : query
  ).all();
  const map = new Map<string, FieldValues>();
  for (const { taskId, fieldId, value } of rows) {
    const values = map.get(taskId) ?? {};
    values[fieldId] = value;
    map.set(taskId, values);
  }
  return map;
}

/**
 * Sets task `taskId`'s values for the fields named in `wanted`; null or
 * empty text clears one. Each field must belong to `projectId`, the task's
 * project. Returns whether anything changed.
 */
export function writeValues(
  tx: Tx,
  { taskId, projectId }: { taskId: string; projectId: string | null },
  wanted: Readonly<Record<string, CustomFieldValue | null>>,
): boolean {
  const had = valuesOf(tx, [taskId]).get(taskId) ?? {};
  let changed = false;
  for (const [fieldId, raw] of Object.entries(wanted)) {
    const field = requireField(tx, fieldId);
    if (field.projectId !== projectId) {
      throw new TaskError(
        `${field.name} is a field of another project than this task's.`,
      );
    }
    const value = typeof raw === 'string' && raw.trim() === '' ? null : raw;
    if (value === had[fieldId] || (value === null && !(fieldId in had)))
      continue;
    changed = true;
    const where = and(
      eq(taskFieldValues.taskId, taskId),
      eq(taskFieldValues.fieldId, fieldId),
    );
    if (value === null) {
      tx.delete(taskFieldValues).where(where).run();
      continue;
    }
    const problem = fieldValueProblem(field, value);
    if (problem) throw new TaskError(problem);
    tx.insert(taskFieldValues)
      .values({ taskId, fieldId, value })
      .onConflictDoUpdate({
        target: [taskFieldValues.taskId, taskFieldValues.fieldId],
        set: { value },
      })
      .run();
  }
  return changed;
}

/**
 * Drops the values tasks `ids` hold for fields outside `projectId`, after
 * they moved there: another project's fields mean nothing in this one.
 */
export function dropOtherProjectValues(
  tx: Tx,
  ids: readonly string[],
  projectId: string | null,
): void {
  if (ids.length === 0) return;
  const ofTasks = inArray(taskFieldValues.taskId, [...ids]);
  if (projectId === null) {
    tx.delete(taskFieldValues).where(ofTasks).run();
    return;
  }
  const own = tx
    .select({ id: customFields.id })
    .from(customFields)
    .where(eq(customFields.projectId, projectId));
  tx.delete(taskFieldValues)
    .where(and(ofTasks, notInArray(taskFieldValues.fieldId, own)))
    .run();
}
