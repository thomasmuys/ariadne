import type { Page } from '@ariadne/contracts';
import { and, asc, eq, isNull, type SQL } from 'drizzle-orm';
import type { WorkspaceDb } from './db/index.ts';
import { pages } from './db/schema.ts';
import { RpcError } from './rpc.ts';

/*
 * What the page store and the trash share about rows of the `pages` table:
 * how to read them, which are live, and how siblings are ordered.
 */

/** A request the client got wrong, such as a missing page or a cycle. */
export class PageError extends RpcError {
  constructor(message: string) {
    super('bad_request', message);
  }
}

export type PageRow = typeof pages.$inferSelect;
export type Tx = Pick<WorkspaceDb, 'select' | 'insert' | 'update' | 'delete'>;

export function toPage(row: PageRow): Page {
  return {
    id: row.id,
    parentId: row.parentId,
    title: row.title,
    icon: row.icon,
    position: row.position,
    isTemplate: row.isTemplate,
    projectId: row.projectId,
    updatedAt: row.updatedAt,
  };
}

export const now = () => new Date().toISOString();
/** Pages in the tree, not in the trash. */
export const live = isNull(pages.trashedAt);
/**
 * The pages a page is ordered among: the children of its parent, or at the
 * top level, the top-level pages of the same project. Pages in the trash
 * have no parent, so the top level leaves them out by name.
 */
export const siblingsWhere = (
  parentId: string | null,
  projectId: string | null,
): SQL | undefined =>
  parentId !== null
    ? eq(pages.parentId, parentId)
    : and(
        isNull(pages.parentId),
        live,
        projectId === null
          ? isNull(pages.projectId)
          : eq(pages.projectId, projectId),
      );

/** `root` and every page inside it, from rows that list each page's parent. */
export function subtree(
  root: string,
  rows: readonly { id: string; parentId: string | null }[],
): string[] {
  const children = new Map<string, string[]>();
  for (const row of rows) {
    if (row.parentId === null) continue;
    const list = children.get(row.parentId) ?? [];
    list.push(row.id);
    children.set(row.parentId, list);
  }
  const found = [root];
  // Each page has one parent, so every id is added once and this ends.
  for (let i = 0; i < found.length; i++) {
    found.push(...(children.get(found[i]!) ?? []));
  }
  return found;
}

/** Numbers the pages among `parentId`'s children (or a top level) from 0. */
export function renumber(
  tx: Tx,
  parentId: string | null,
  projectId: string | null,
): void {
  tx.select()
    .from(pages)
    .where(siblingsWhere(parentId, projectId))
    .orderBy(asc(pages.position))
    .all()
    .forEach((row, position) => {
      if (row.position !== position) {
        tx.update(pages)
          .set({ position, updatedAt: now() })
          .where(eq(pages.id, row.id))
          .run();
      }
    });
}

/** The page, unless it is missing or in the trash. */
export function requireLive(
  tx: Pick<WorkspaceDb, 'select'>,
  id: string,
): PageRow {
  const row = tx
    .select()
    .from(pages)
    .where(and(eq(pages.id, id), live))
    .get();
  if (!row) throw new PageError('Page not found');
  return row;
}
