import { eq } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { projects } from '../db/projects-schema.ts';
import { pages } from '../db/schema.ts';

/*
 * Each project's tasks are a database whose id is the project's (#1162).
 * These tell the two kinds of database apart by id, for code that takes
 * either.
 */

type Reader = Pick<WorkspaceDb, 'select'>;

/** Project `id`'s name, if `id` names a project. */
function projectName(tx: Reader, id: string): string | undefined {
  return tx
    .select({ name: projects.name })
    .from(projects)
    .where(eq(projects.id, id))
    .get()?.name;
}

/** Whether `id` names a project, whose tasks are a database (#1162). */
export function isTaskDatabase(tx: Reader, id: string): boolean {
  return projectName(tx, id) !== undefined;
}

/** A database's name: its page's title, or its project's name. */
export function databaseName(tx: Reader, id: string): string {
  const name =
    projectName(tx, id) ??
    tx.select({ title: pages.title }).from(pages).where(eq(pages.id, id)).get()
      ?.title;
  return name?.trim() || 'Untitled';
}
