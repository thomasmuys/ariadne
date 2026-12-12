import { DatabaseViewId } from './database-views.ts';
import { PageId } from './pages.ts';

/*
 * A database block (#911): a database, or one view of it, live inside a
 * page. An inline database is a subpage of the page that shows it; a linked
 * view shows a database that lives elsewhere. In Markdown it is a link to
 * `ariadne:database?id=…&view=…` alone in its paragraph, so agents read
 * which database it shows and add one by writing that line.
 */

/** The editor node, and the Yjs element a page stores it as. */
export const DATABASE_BLOCK_NODE = 'databaseBlock';

/** What a database block's Markdown link points to, before its query. */
export const DATABASE_BLOCK_LINK = 'ariadne:database';

/**
 * Which database a block shows, and which of its views. Either may be
 * empty: no database yet (a linked view waiting for its pick), or no view
 * (the database's first).
 */
export interface DatabaseBlockAttrs {
  databaseId: string;
  viewId: string;
}

/** A block that shows nothing yet. */
export const EMPTY_DATABASE_BLOCK: DatabaseBlockAttrs = {
  databaseId: '',
  viewId: '',
};

const pageId = (value: unknown) =>
  PageId.safeParse(value).success ? (value as string) : '';
const viewId = (value: unknown) =>
  DatabaseViewId.safeParse(value).success ? (value as string) : '';

/**
 * A block's attributes from any value (a stored node's, a parsed link),
 * each id kept only when it is one.
 */
export function databaseBlockAttrs(
  raw: Partial<Record<keyof DatabaseBlockAttrs, unknown>>,
): DatabaseBlockAttrs {
  return { databaseId: pageId(raw.databaseId), viewId: viewId(raw.viewId) };
}

/** The block's link: `ariadne:database?id=<page id>&view=<view id>`. */
export function databaseBlockHref(attrs: DatabaseBlockAttrs): string {
  const params = new URLSearchParams({ id: attrs.databaseId });
  if (attrs.viewId) params.set('view', attrs.viewId);
  return `${DATABASE_BLOCK_LINK}?${params.toString()}`;
}

/** Longest link read; a real one is under a hundred characters. */
const MAX_HREF = 200;

/**
 * The attributes a block's link holds, or undefined when `href` is not one:
 * it must name a database by id, may name a view, and nothing else.
 */
export function databaseBlockFromHref(
  href: string,
): DatabaseBlockAttrs | undefined {
  if (href.length > MAX_HREF || !href.startsWith(`${DATABASE_BLOCK_LINK}?`)) {
    return undefined;
  }
  const params = new URLSearchParams(
    href.slice(DATABASE_BLOCK_LINK.length + 1),
  );
  const keys = [...params.keys()];
  if (keys.some((key) => key !== 'id' && key !== 'view')) return undefined;
  if (params.getAll('id').length !== 1 || params.getAll('view').length > 1) {
    return undefined;
  }
  const attrs = databaseBlockAttrs({
    databaseId: params.get('id'),
    viewId: params.get('view'),
  });
  if (!attrs.databaseId) return undefined;
  if (params.has('view') && !attrs.viewId) return undefined;
  return attrs;
}
