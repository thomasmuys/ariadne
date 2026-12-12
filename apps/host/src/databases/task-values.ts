import {
  TaskActor,
  type DatabaseRow,
  type Property,
  type RowAuthor,
} from '@ariadne/contracts';
import { and, eq, inArray, or, sql } from 'drizzle-orm';
import { taskPropertyValues } from '../db/databases-schema.ts';
import type { WorkspaceDb } from '../db/index.ts';
import { tasks } from '../db/schema.ts';
import { taskActivity } from '../db/task-activity-schema.ts';
import { ACTOR_AUTHORS } from '../origins.ts';
import { now, sliced, type Tx } from '../page-rows.ts';

/*
 * A project's tasks as rows of its database (#1166), read in a few
 * statements whatever their number: their stored values, their ID (the
 * task's own number, so it never changes) and who made and last changed
 * them, from their activity. Rollups over a project's tasks read these,
 * and so does the open task.
 */

type Reader = Pick<WorkspaceDb, 'select'>;

/** Who an activity entry names, as a row's author; you when unreadable. */
function authorOf(actor: unknown): RowAuthor {
  const parsed = TaskActor.safeParse(actor);
  return parsed.success ? ACTOR_AUTHORS[parsed.data.kind] : 'user';
}

/**
 * Who made each of `rows` and who changed it last, from its first
 * `created` entry and its last entry that changed it (a comment changes
 * nothing). Tasks made before their activity was kept read as yours.
 */
function fillAuthors(tx: Reader, rows: Map<string, DatabaseRow>): void {
  const { id, taskId, kind, actor } = taskActivity;
  for (const slice of sliced([...rows.keys()])) {
    const first = tx
      .select({ id: sql<number>`min(${id})` })
      .from(taskActivity)
      .where(and(inArray(taskId, slice), eq(kind, 'created')))
      .groupBy(taskId);
    const last = tx
      .select({ id: sql<number>`max(${id})` })
      .from(taskActivity)
      .where(and(inArray(taskId, slice), sql`${kind} <> 'commented'`))
      .groupBy(taskId);
    for (const entry of tx
      .select({ taskId, kind, actor })
      .from(taskActivity)
      .where(or(inArray(id, first), inArray(id, last)))
      .orderBy(id)
      .all()) {
      const row = rows.get(entry.taskId);
      if (!row) continue;
      const author = authorOf(entry.actor);
      // In order, so the last entry read is the last change.
      if (entry.kind === 'created') row.createdBy = author;
      row.editedBy = author;
    }
  }
}

/**
 * The tasks among `ids` (all of the project's when left out) that are
 * rows of project `projectId`'s tasks, as database rows with their stored
 * values among `own`, the project's properties, and their IDs and authors.
 * Relation values still hold what they can't show (see `showLinks`), and
 * rollups and formulas are not worked out.
 */
export function taskRowsAmong(
  tx: Reader,
  projectId: string,
  own: readonly Property[],
  ids?: readonly string[],
): DatabaseRow[] {
  const columns = {
    id: tasks.id,
    number: tasks.number,
    title: tasks.title,
    createdAt: tasks.createdAt,
    updatedAt: tasks.updatedAt,
  };
  const ofProject = eq(tasks.projectId, projectId);
  const found =
    ids === undefined
      ? tx.select(columns).from(tasks).where(ofProject).all()
      : sliced(ids).flatMap((slice) =>
          tx
            .select(columns)
            .from(tasks)
            .where(and(ofProject, inArray(tasks.id, slice)))
            .all(),
        );
  const numbered = own.filter((p) => p.type === 'id');
  const known = new Set(own.map((p) => p.id));
  const rows = new Map<string, DatabaseRow>();
  for (const task of found.sort((a, b) => a.number - b.number)) {
    const values: DatabaseRow['values'] = {};
    for (const property of numbered) values[property.id] = task.number;
    rows.set(task.id, {
      id: task.id,
      title: task.title,
      values,
      createdAt: task.createdAt,
      updatedAt: task.updatedAt,
      createdBy: 'user',
      editedBy: 'user',
    });
  }
  for (const slice of sliced([...rows.keys()])) {
    for (const value of tx
      .select()
      .from(taskPropertyValues)
      .where(inArray(taskPropertyValues.taskId, slice))
      .all()) {
      const row = rows.get(value.taskId);
      // An ID is the task's number, whatever an older type left stored.
      const property = known.has(value.propertyId);
      if (row && property && !(value.propertyId in row.values)) {
        row.values[value.propertyId] = value.value;
      }
    }
  }
  // Activity is only read when a property shows who made or changed a task.
  if (own.some((p) => p.type === 'createdBy' || p.type === 'editedBy')) {
    fillAuthors(tx, rows);
  }
  return [...rows.values()];
}

/**
 * Writes relation `propertyId`'s values on tasks, the other side of a
 * two-way relation (#1166): null takes one off. The tasks get a new
 * `updatedAt`, as rows a link reaches do. Answers with the tasks written.
 */
export function writeTaskLinks(
  tx: Tx,
  propertyId: string,
  values: ReadonlyMap<string, string[] | null>,
): string[] {
  for (const [taskId, value] of values) {
    if (value === null) {
      tx.delete(taskPropertyValues)
        .where(
          and(
            eq(taskPropertyValues.taskId, taskId),
            eq(taskPropertyValues.propertyId, propertyId),
          ),
        )
        .run();
      continue;
    }
    tx.insert(taskPropertyValues)
      .values({ taskId, propertyId, value })
      .onConflictDoUpdate({
        target: [taskPropertyValues.taskId, taskPropertyValues.propertyId],
        set: { value },
      })
      .run();
  }
  const written = [...values.keys()];
  const at = now();
  for (const slice of sliced(written)) {
    tx.update(tasks)
      .set({ updatedAt: at })
      .where(inArray(tasks.id, slice))
      .run();
  }
  return written;
}
