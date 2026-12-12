import type { Shell } from '../../shell.ts';
import type { MoveTarget, TreeRow } from '../tree.ts';

/**
 * What the sidebar's parts share. Each part reads the fields live: another
 * part may have replaced `rows` or moved the tab stop since.
 */
export interface TreeContext {
  readonly shell: Shell;
  readonly tree: HTMLUListElement;
  /** Says there are no pages. */
  readonly empty: HTMLElement;
  readonly titleInput: HTMLTextAreaElement;
  /** The tree's rows in order, drawn or not. */
  rows: TreeRow[];
  /** The row that takes the tree's one tab stop (roving tabindex). */
  roving: string | undefined;
  /** The page being dragged. */
  dragged: string | undefined;
}

/** What a row's buttons, keys and drops do to pages. */
export interface PageActions {
  createPage(parentId: string | null): Promise<void>;
  deletePage(id: string): Promise<void>;
  movePage(id: string, target: MoveTarget): Promise<void>;
}
