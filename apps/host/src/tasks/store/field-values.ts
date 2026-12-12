import {
  isEmptyValue,
  isSetByAriadne,
  propertyValueProblem,
  type CustomField,
  type FieldChoice,
  type Property,
  type PropertyValue,
  type RowAuthor,
  type RowValues,
} from '@ariadne/contracts';
import { and, asc, eq, inArray, isNotNull, notInArray } from 'drizzle-orm';
import { properties, taskPropertyValues } from '../../db/databases-schema.ts';
import { settleLinks } from '../../databases/relations.ts';
import { mirrorLinks } from '../../databases/row-links.ts';
import { TaskError, type Tx } from './rows.ts';

/*
 * A task's property is a property of its project's tasks (epic #882):
 * stored in `properties` with a project as owner, its values in a database
 * row's shapes (#1162). The task views see the four older types as custom
 * fields until they move onto database views (#1163).
 */

type PropertyRow = typeof properties.$inferSelect;

/** Properties that are a project's task fields, not a database's. */
export const taskFields = isNotNull(properties.projectId);

/**
 * A project's task property as the custom field the task views know, or
 * undefined for a type they don't show yet (#1162).
 */
export function toField(row: PropertyRow): CustomField | undefined {
  const type = fieldType(row);
  if (row.projectId === null || type === undefined) return undefined;
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    type,
    choices: (row.options.choices ?? []).map((choice) => ({ ...choice })),
  };
}

/** A task property's type as a custom field's, if it is one of the four. */
function fieldType(row: PropertyRow): CustomField['type'] | undefined {
  const { type } = row;
  if (type === 'select') return 'choice';
  if (type === 'text' || type === 'number' || type === 'date') return type;
  return undefined;
}

/** A project's task property row as a database property (#1162). */
function toProperty(row: PropertyRow, projectId: string): Property {
  return {
    id: row.id,
    databaseId: projectId,
    name: row.name,
    type: row.type,
    options: row.options,
  };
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
  const field = row && toField(row);
  if (!field) throw new TaskError('Custom field not found');
  return field;
}

/** Task property values per task (all tasks, or just `ids`). */
export function valuesOf(
  tx: Tx,
  ids?: readonly string[],
): Map<string, RowValues> {
  const query = tx.select().from(taskPropertyValues);
  const rows = (
    ids ? query.where(inArray(taskPropertyValues.taskId, [...ids])) : query
  ).all();
  const map = new Map<string, RowValues>();
  for (const { taskId, propertyId, value } of rows) {
    const values = map.get(taskId) ?? {};
    values[propertyId] = value;
    map.set(taskId, values);
  }
  return map;
}

/** What `writeValues` did. */
/**
 * Sets task `taskId`'s values for the properties named in `wanted`; null,
 * blank text or an empty value takes one off. Each must be a property of `projectId`,
 * the task's project, and take its value as a database row's would: a
 * relation only links what it can (#1162), and the other side of a
 * two-way one follows, into `sink` (#1166). Ariadne's own values (a
 * rollup, a formula, an ID) are never set. Answers whether any changed.
 */
export function writeValues(
  tx: Tx,
  { taskId, projectId }: { taskId: string; projectId: string | null },
  wanted: Readonly<Record<string, PropertyValue | null>>,
  sink: LinkSink,
): boolean {
  const had = valuesOf(tx, [taskId]).get(taskId) ?? {};
  const next: Record<string, PropertyValue | null> = {};
  const relations: Property[] = [];
  for (const [id, raw] of Object.entries(wanted)) {
    const property = requireOwn(tx, id, projectId);
    const value = checkedValue(property, raw);
    if (sameValue(had[id], value)) continue;
    next[id] = value;
    if (property.type === 'relation') relations.push(property);
  }
  // A new link must be something the relation links; one to a task or
  // page in the trash, which the writer couldn't see, stays.
  const links = relations.map((property) => ({
    rowId: taskId,
    property,
    before: had[property.id] ?? null,
    after: next[property.id] ?? undefined,
  }));
  for (const fix of settleLinks(tx, links)) {
    next[fix.property.id] = fix.value;
    const link = links.find((l) => l.property.id === fix.property.id);
    if (link) link.after = fix.value;
  }
  for (const [id, value] of Object.entries(next)) {
    const where = and(
      eq(taskPropertyValues.taskId, taskId),
      eq(taskPropertyValues.propertyId, id),
    );
    if (value === null) {
      tx.delete(taskPropertyValues).where(where).run();
      continue;
    }
    tx.insert(taskPropertyValues)
      .values({ taskId, propertyId: id, value })
      .onConflictDoUpdate({
        target: [taskPropertyValues.taskId, taskPropertyValues.propertyId],
        set: { value },
      })
      .run();
  }
  addLinked(sink.linked, mirrorLinks(tx, links, sink.author));
  return Object.keys(next).length > 0;
}

/**
 * `raw` as task property `property` stores it: null for nothing (blank
 * text, an empty value). Throws when it can't hold it, or Ariadne sets it.
 */
function checkedValue(
  property: Property,
  raw: PropertyValue | null,
): PropertyValue | null {
  if (isSetByAriadne(property.type)) {
    throw new TaskError(`${property.name} is set by Ariadne.`);
  }
  const blank = typeof raw === 'string' && raw.trim() === '';
  const value = raw === null || blank || isEmptyValue(raw) ? null : raw;
  const problem =
    value === null ? undefined : propertyValueProblem(property, value);
  if (problem) throw new TaskError(problem);
  return value;
}

/** Rows or tasks the other side of two-way relations changed, by database. */
export type LinkedRows = Map<string, string[]>;

/**
 * Where a change that copies or drops task values mirrors their links
 * (#1166): who makes it, and the rows it changed on the other side.
 */
export interface LinkSink {
  author: RowAuthor;
  linked: LinkedRows;
}

/** Adds `more`'s rows to `into`, by database. */
function addLinked(
  into: LinkedRows,
  more: ReadonlyMap<string, readonly string[]> | undefined,
): void {
  for (const [databaseId, rows] of more ?? []) {
    into.set(databaseId, [...(into.get(databaseId) ?? []), ...rows]);
  }
}

/** The `linked` rows of several writes (or changes), merged, by database. */
export function mergeLinked(
  writes: readonly { linked?: ReadonlyMap<string, readonly string[]> }[],
): LinkedRows {
  const linked: LinkedRows = new Map();
  for (const write of writes) addLinked(linked, write.linked);
  return linked;
}

/**
 * Mirrors task `taskId`'s relation values going from `before` to `after`,
 * written or dropped without `writeValues` (a repeat's copy, a move to
 * another project), onto the other side of two-way relations.
 */
export function mirrorTaskValues(
  tx: Tx,
  taskId: string,
  { before, after }: { before: RowValues; after: RowValues },
  sink: LinkSink,
): void {
  const ids = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  if (ids.length === 0) return;
  const links = tx
    .select()
    .from(properties)
    .where(and(inArray(properties.id, ids), eq(properties.type, 'relation')))
    .all()
    .flatMap((row) =>
      row.projectId
        ? [
            {
              rowId: taskId,
              property: toProperty(row, row.projectId),
              before: before[row.id] ?? null,
              after: after[row.id],
            },
          ]
        : [],
    );
  addLinked(sink.linked, mirrorLinks(tx, links, sink.author));
}

const sameValue = (
  had: PropertyValue | undefined,
  value: PropertyValue | null,
) =>
  value === null
    ? had === undefined
    : JSON.stringify(had) === JSON.stringify(value);

/** Task property `id`, which must belong to `projectId`. */
function requireOwn(tx: Tx, id: string, projectId: string | null): Property {
  const row = tx
    .select()
    .from(properties)
    .where(and(eq(properties.id, id), taskFields))
    .get();
  if (!row?.projectId) throw new TaskError('Property not found');
  if (row.projectId !== projectId) {
    throw new TaskError(
      `${row.name} is a property of another project than this task's.`,
    );
  }
  return toProperty(row, row.projectId);
}

/**
 * A project's task properties, in order, as database properties; every
 * project's, project by project, without `projectId`.
 */
export function taskPropertiesOf(tx: Tx, projectId?: string): Property[] {
  return tx
    .select()
    .from(properties)
    .where(
      projectId === undefined
        ? taskFields
        : eq(properties.projectId, projectId),
    )
    .orderBy(asc(properties.projectId), asc(properties.position))
    .all()
    .flatMap((row) => (row.projectId ? [toProperty(row, row.projectId)] : []));
}

/**
 * Drops the values tasks `ids` hold for fields outside `projectId`, after
 * they moved there: another project's fields mean nothing in this one. The
 * other side of a two-way relation lets go of them too (#1166).
 */
export function dropOtherProjectValues(
  tx: Tx,
  ids: readonly string[],
  projectId: string | null,
  sink: LinkSink,
): void {
  if (ids.length === 0) return;
  const kept = new Set(
    projectId === null
      ? []
      : taskPropertiesOf(tx, projectId).map((property) => property.id),
  );
  for (const [taskId, values] of valuesOf(tx, ids)) {
    const before = Object.fromEntries(
      Object.entries(values).filter(([id]) => !kept.has(id)),
    );
    mirrorTaskValues(tx, taskId, { before, after: {} }, sink);
  }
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
