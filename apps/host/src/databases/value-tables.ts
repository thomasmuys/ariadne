import type { RowValue } from '@ariadne/contracts';
import { eq } from 'drizzle-orm';
import {
  databases,
  pagePropertyValues,
  taskPropertyValues,
} from '../db/databases-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { projects } from '../db/projects-schema.ts';
import { tasks } from '../db/schema.ts';
import { PageError, sliced, type Tx } from '../page-rows.ts';
import { rowIdsOf } from './row-text.ts';

/*
 * Where a database's values live (#1162): a database page's rows keep
 * theirs in `page_property_values`, a project's tasks in
 * `task_property_values`. A property's own changes (retype, duplicate,
 * delete, restore) read and write through one of these, so both kinds of
 * database share them.
 */

type Reader = Pick<WorkspaceDb, 'select'>;

/** One database's stored values, by property. */
export interface ValueTable {
  /** What owns the database's properties: a database page or a project. */
  owner: { databaseId: string | null; projectId: string | null };
  /** Every row's stored value for property `propertyId`. */
  all(tx: Reader, propertyId: string): RowValue[];
  insert(tx: Tx, propertyId: string, values: readonly RowValue[]): void;
  /** Takes property `propertyId` off every row. */
  clear(tx: Tx, propertyId: string): void;
  /** The database's rows that can hold values, the trashed ones too. */
  rowIds(tx: Reader): string[];
}

/** Whether `id` names a project, whose tasks are a database (#1162). */
export function isTaskDatabase(tx: Reader, id: string): boolean {
  return (
    tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, id))
      .get() !== undefined
  );
}

/** Whether database page `id` exists, in use or turned off. */
function isDatabasePage(tx: Reader, id: string): boolean {
  return (
    tx
      .select({ id: databases.pageId })
      .from(databases)
      .where(eq(databases.pageId, id))
      .get() !== undefined
  );
}

/**
 * The values of database `databaseId`, a database page's or a project's
 * tasks'; undefined when it is neither.
 */
function valueTableOf(tx: Reader, databaseId: string): ValueTable | undefined {
  if (isTaskDatabase(tx, databaseId)) return taskTable(databaseId);
  return isDatabasePage(tx, databaseId) ? pageTable(databaseId) : undefined;
}

function pageTable(databaseId: string): ValueTable {
  const values = pagePropertyValues;
  return {
    owner: { databaseId, projectId: null },
    all: (tx, propertyId) =>
      tx
        .select({ rowId: values.pageId, value: values.value })
        .from(values)
        .where(eq(values.propertyId, propertyId))
        .all(),
    insert(tx, propertyId, rows) {
      for (const slice of sliced(rows)) {
        tx.insert(values)
          .values(
            slice.map(({ rowId, value }) => ({
              pageId: rowId,
              propertyId,
              value,
            })),
          )
          .run();
      }
    },
    clear: (tx, propertyId) =>
      void tx.delete(values).where(eq(values.propertyId, propertyId)).run(),
    rowIds: (tx) => rowIdsOf(tx, databaseId),
  };
}

function taskTable(projectId: string): ValueTable {
  const values = taskPropertyValues;
  return {
    owner: { databaseId: null, projectId },
    all: (tx, propertyId) =>
      tx
        .select({ rowId: values.taskId, value: values.value })
        .from(values)
        .where(eq(values.propertyId, propertyId))
        .all(),
    insert(tx, propertyId, rows) {
      for (const slice of sliced(rows)) {
        tx.insert(values)
          .values(
            slice.map(({ rowId, value }) => ({
              taskId: rowId,
              propertyId,
              value,
            })),
          )
          .run();
      }
    },
    clear: (tx, propertyId) =>
      void tx.delete(values).where(eq(values.propertyId, propertyId)).run(),
    // A trashed task leaves the table; its snapshot keeps its values.
    rowIds: (tx) =>
      tx
        .select({ id: tasks.id })
        .from(tasks)
        .where(eq(tasks.projectId, projectId))
        .all()
        .map((row) => row.id),
  };
}

/** The values of `databaseId`, which must be a database page or a project. */
export function requireValueTable(tx: Reader, databaseId: string): ValueTable {
  const table = valueTableOf(tx, databaseId);
  if (!table) throw new PageError('That database is gone.');
  return table;
}
