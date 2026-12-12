import {
  fieldValueProblem,
  type CustomField,
  type CustomFieldValue,
  type FieldChoice,
  type FieldValues,
} from '@ariadne/contracts';
import { and, eq, inArray, isNotNull, notInArray } from 'drizzle-orm';
import { properties, taskPropertyValues } from '../../db/databases-schema.ts';
import { TaskError, type Tx } from './rows.ts';

/*
 * A task's custom field is a property of its project's tasks (epic #882):
 * stored in `properties` with a project as owner, a choice field as a
 * select. The task views see them as custom fields until they move onto
 * database views (#915).
 */

type PropertyRow = typeof properties.$inferSelect;

/** Properties that are a project's task fields, not a database's. */
export const taskFields = isNotNull(properties.projectId);

/** A project's task property as the custom field the task views know. */
export function toField(row: PropertyRow): CustomField {
  if (row.projectId === null) {
    // Callers read task properties only (`taskFields`).
    throw new Error(`Property ${row.id} belongs to a database, not tasks`);
  }
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    type: fieldType(row),
    choices: (row.options.choices ?? []).map((choice) => ({ ...choice })),
  };
}

/** A task property's type as a custom field's: tasks have only four (#915). */
function fieldType(row: PropertyRow): CustomField['type'] {
  const { type } = row;
  if (type === 'select') return 'choice';
  if (type === 'text' || type === 'number' || type === 'date') return type;
  throw new Error(`Task property ${row.id} has a type tasks lack: ${type}`);
}

/** What `properties` stores for a custom field of `type` with `choices`. */
export function fieldColumns(
  type: CustomField['type'],
  choices: readonly FieldChoice[],
): Pick<PropertyRow, 'type' | 'options'> {
  return type === 'choice'
    ? { type: 'select', options: { choices: [...choices] } }
    : { type, options: {} };
}

export function requireField(tx: Tx, id: string): CustomField {
  const row = tx
    .select()
    .from(properties)
    .where(and(eq(properties.id, id), taskFields))
    .get();
  if (!row) throw new TaskError('Custom field not found');
  return toField(row);
}

/** Custom field values per task (all tasks, or just `ids`). */
export function valuesOf(
  tx: Tx,
  ids?: readonly string[],
): Map<string, FieldValues> {
  const query = tx.select().from(taskPropertyValues);
  const rows = (
    ids ? query.where(inArray(taskPropertyValues.taskId, [...ids])) : query
  ).all();
  const map = new Map<string, FieldValues>();
  for (const { taskId, propertyId, value } of rows) {
    const values = map.get(taskId) ?? {};
    values[propertyId] = value;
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
      eq(taskPropertyValues.taskId, taskId),
      eq(taskPropertyValues.propertyId, fieldId),
    );
    if (value === null) {
      tx.delete(taskPropertyValues).where(where).run();
      continue;
    }
    const problem = fieldValueProblem(field, value);
    if (problem) throw new TaskError(problem);
    tx.insert(taskPropertyValues)
      .values({ taskId, propertyId: fieldId, value })
      .onConflictDoUpdate({
        target: [taskPropertyValues.taskId, taskPropertyValues.propertyId],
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
  const ofTasks = inArray(taskPropertyValues.taskId, [...ids]);
  if (projectId === null) {
    tx.delete(taskPropertyValues).where(ofTasks).run();
    return;
  }
  const own = tx
    .select({ id: properties.id })
    .from(properties)
    .where(eq(properties.projectId, projectId));
  tx.delete(taskPropertyValues)
    .where(and(ofTasks, notInArray(taskPropertyValues.propertyId, own)))
    .run();
}
