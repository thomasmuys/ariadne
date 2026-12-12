import type { Page } from '@ariadne/contracts';
import { and, eq, isNull, type SQL } from 'drizzle-orm';
import type { WorkspaceDb } from './db/index.ts';
import { pages } from './db/schema.ts';
import { databasesAmong } from './databases/store.ts';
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

/** A row as a page; `isDatabase` comes from `DatabaseStore`. */
export function toPage(row: PageRow, isDatabase: boolean): Page {
  return {
    id: row.id,
    parentId: row.parentId,
    title: row.title,
    icon: row.icon,
    position: row.position,
    isTemplate: row.isTemplate,
    isDatabase,
    projectId: row.projectId,
    updatedAt: row.updatedAt,
  };
}

/** Rows as pages, each marked whether it is a database. */
export function toPages(
  tx: Pick<WorkspaceDb, 'select'>,
  rows: readonly PageRow[],
): Page[] {
  // Past a few hundred ids, reading every database is cheaper (and stays
  // under SQLite's limit on bound values).
  const isDatabase = databasesAmong(
    tx,
    rows.length > 500 ? undefined : rows.map((row) => row.id),
  );
  return rows.map((row) => toPage(row, isDatabase.has(row.id)));
}

export const now = () => new Date().toISOString();

/** SQLite takes so many values per statement; read and write in slices. */
export const SLICE = 500;

/** `ids` in slices of `SLICE`, for one statement each. */
export function sliced<T>(ids: readonly T[]): T[][] {
  const slices: T[][] = [];
  for (let at = 0; at < ids.length; at += SLICE) {
    slices.push(ids.slice(at, at + SLICE));
  }
  return slices;
}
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

/** Each page's children, from rows that list each page's parent. */
export function childrenOf(
  rows: readonly { id: string; parentId: string | null }[],
): Map<string, string[]> {
  const children = new Map<string, string[]>();
  for (const row of rows) {
    if (row.parentId === null) continue;
    const list = children.get(row.parentId) ?? [];
    list.push(row.id);
    children.set(row.parentId, list);
  }
  return children;
}

/** `root` and every page inside it, from rows that list each page's parent. */
export function subtree(
  root: string,
  rows: readonly { id: string; parentId: string | null }[],
): string[] {
  return subtreeIn(root, childrenOf(rows));
}

/** `root` and every page inside it, from `childrenOf`: for many roots. */
export function subtreeIn(
  root: string,
  children: ReadonlyMap<string, readonly string[]>,
): string[] {
  const found = [root];
  // Each page has one parent, so every id is added once and this ends.
  for (let i = 0; i < found.length; i++) {
    found.push(...(children.get(found[i]!) ?? []));
  }
  return found;
}

/** Refuses page `id` unless it is a database in use. */
export function requireDatabase(tx: Tx, id: string): void {
  if (!databasesAmong(tx, [id]).has(id)) {
    throw new PageError('That page is not a database.');
  }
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
