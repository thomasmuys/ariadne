import type { PropertyValue, RowProperties } from '@ariadne/contracts';
import { eq } from 'drizzle-orm';
import { taskPropertyValues } from '../db/databases-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { tasks } from '../db/schema.ts';
import { propertiesOf } from './property-reads.ts';
import { showLinks } from './relations.ts';

/*
 * A project's tasks as a database (#1162): each task is a row of its
 * project's tasks, whose id is the project's. Tasks keep their own table
 * and store, which writes their values (keeping their activity and telling
 * the task views); this reads them as a row page's are read.
 */

type Reader = Pick<WorkspaceDb, 'select'>;

/** What the databases module needs of the task store, which it gives. */
export interface TaskRows {
  onChange(listener: (change: { kind: string }) => void): unknown;
  /** Sets task `id`'s values by property id; null takes one off. */
  setFields(
    id: string,
    fields: { fieldValues: Record<string, PropertyValue | null> },
    origin?: unknown,
  ): unknown;
  fields: {
    /** Task properties changed here: the task views read them again. */
    told(origin: unknown): void;
    /** Task properties changed in the task store (the Fields dialog). */
    onProperties(
      listener: (projectId: string, origin: unknown) => void,
    ): unknown;
  };
}

/**
 * The database task `id` is a row of: its project. Null for a task in no
 * project, undefined when `id` is no task.
 */
export function taskDatabaseOf(
  tx: Reader,
  id: string,
): string | null | undefined {
  return tx
    .select({ projectId: tasks.projectId })
    .from(tasks)
    .where(eq(tasks.id, id))
    .get()?.projectId;
}

/**
 * Task `id` as a row of its project's tasks, with every task property and
 * its values; null when it is no task, or in no project.
 */
export function readTaskRow(tx: Reader, id: string): RowProperties | null {
  const task = tx
    .select({
      projectId: tasks.projectId,
      createdAt: tasks.createdAt,
      updatedAt: tasks.updatedAt,
    })
    .from(tasks)
    .where(eq(tasks.id, id))
    .get();
  if (!task?.projectId) return null;
  const own = propertiesOf(tx, task.projectId);
  const known = new Set(own.map((p) => p.id));
  const row: RowProperties = {
    databaseId: task.projectId,
    properties: own,
    values: {},
    createdAt: task.createdAt,
    updatedAt: task.updatedAt,
    // Tasks don't keep who made them yet (#1166).
    createdBy: 'user',
    editedBy: 'user',
  };
  for (const value of tx
    .select()
    .from(taskPropertyValues)
    .where(eq(taskPropertyValues.taskId, id))
    .all()) {
    if (known.has(value.propertyId)) {
      row.values[value.propertyId] = value.value;
    }
  }
  showLinks(tx, own, [row]);
  return row;
}
