import type { DatabaseBlockAttrs, Page } from '@ariadne/contracts';

/*
 * What a database block in a page shows (#911), worked out from its
 * attributes and the window's pages: its database, a pick for a linked
 * view still without one, or why its database can't show.
 */

export type BlockState =
  /** A linked view waiting for its database. */
  | { kind: 'pick' }
  /** Its database is not in the page list; the trash is being asked. */
  | { kind: 'loading' }
  /** `inline` when the database is a subpage of the page showing it. */
  | { kind: 'database'; page: Page; inline: boolean }
  /** Its database was turned back into an ordinary page. */
  | { kind: 'page'; page: Page }
  | { kind: 'trashed'; title: string }
  | { kind: 'deleted' };

export interface BlockStateInput {
  attrs: DatabaseBlockAttrs;
  pages: readonly Page[];
  /** The page the block is in. */
  pageId: string | undefined;
  /**
   * The titles of trashed pages by id, once the trash was read since the
   * database left the page list; undefined until then.
   */
  trash: ReadonlyMap<string, string> | undefined;
}

export function blockState({
  attrs,
  pages,
  pageId,
  trash,
}: BlockStateInput): BlockState {
  const id = attrs.databaseId;
  if (!id) return { kind: 'pick' };
  const page = pages.find((p) => p.id === id);
  if (page?.isDatabase) {
    return { kind: 'database', page, inline: page.parentId === pageId };
  }
  if (page) return { kind: 'page', page };
  if (!trash) return { kind: 'loading' };
  const title = trash.get(id);
  return title === undefined
    ? { kind: 'deleted' }
    : { kind: 'trashed', title: title || 'Untitled' };
}

/** What the block says about its state, where it says anything. */
export function stateText(state: BlockState): string {
  switch (state.kind) {
    case 'loading':
      return 'Loading…';
    case 'page':
      return `“${state.page.title || 'Untitled'}” is a page now, not a database.`;
    case 'trashed':
      return `“${state.title}” is in the trash.`;
    case 'deleted':
      return 'This database was deleted.';
    default:
      return '';
  }
}
