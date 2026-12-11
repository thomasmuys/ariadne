import { didAction } from '../../tips/actions.ts';
import { el } from '../../dom.ts';
import { createVirtualList } from '../../virtual-list/virtual-list.ts';
import { keyboardMove, type TreeRow } from '../tree.ts';
import type { PageActions, TreeContext } from './context.ts';
import { wireDrag } from './drag.ts';
import { renderTreeRow } from './tree-row.ts';

const MOVE_KEYS = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowRight: 'in',
  ArrowLeft: 'out',
} as const;

/** The tree's drawn rows. */
export interface TreeList {
  /** Shows `ctx.rows`. */
  setRows(): void;
  /** The drawn row of `id`, if it is drawn. */
  row(id: string): HTMLElement | undefined;
}

/**
 * The tree's rows: drawn as they scroll into view, with one tab stop that
 * the arrows move, keys that open, add, move and delete pages, and drag
 * and drop.
 */
export function createTreeList(
  ctx: TreeContext,
  actions: PageActions,
): TreeList {
  const { shell } = ctx;
  const open = (id: string) => {
    shell.showPages(id);
    didAction('page-opened-from-tree');
    return shell.openPage(id);
  };
  // Long trees draw only the rows in view. The tab stop and a dragged row
  // stay drawn, so Tab and a drop still find them.
  const list = createVirtualList<TreeRow>({
    container: ctx.tree,
    key: (row) => row.page.id,
    render: (node) =>
      renderTreeRow(shell, node, ctx.roving, {
        open(id) {
          shell.focusedId = id;
          shell.run(open(id));
        },
        add: (id) => shell.run(actions.createPage(id)),
        remove: (id) => shell.run(actions.deletePage(id)),
        drag: (row, id) => wireDrag(ctx, row, id, actions),
        key: (event, id) => shell.run(onItemKey(event, id)),
        focus(id) {
          shell.focusedId = id;
          setRoving(id);
        },
      }),
    spacer: () => el('li'),
    keep: () => [ctx.roving, ctx.dragged],
    // A one-line `.row` in sidebar.css, as drawn.
    rowHeight: 29,
  });

  /** Moves the tree's tab stop to the row of `id`. */
  function setRoving(id: string): void {
    if (ctx.roving === id) return;
    const before = ctx.roving === undefined ? undefined : list.row(ctx.roving);
    if (before) before.tabIndex = -1;
    ctx.roving = id;
    const row = list.row(id);
    if (row) row.tabIndex = 0;
  }

  async function onItemKey(event: KeyboardEvent, id: string): Promise<void> {
    const { rows } = ctx;
    const at = rows.findIndex((row) => row.page.id === id);
    const focusItem = (row: TreeRow | undefined) => {
      if (!row) return;
      event.preventDefault();
      setRoving(row.page.id);
      list.reveal(row.page.id)?.focus();
    };

    if (event.altKey && event.key in MOVE_KEYS) {
      event.preventDefault();
      const target = keyboardMove(
        shell.pages,
        id,
        MOVE_KEYS[event.key as keyof typeof MOVE_KEYS],
      );
      if (target) await actions.movePage(id, target);
      return;
    }
    switch (event.key) {
      case 'ArrowDown':
        return focusItem(rows[at + 1]);
      case 'ArrowUp':
        return focusItem(rows[at - 1]);
      case 'Home':
        return focusItem(rows[0]);
      case 'End':
        return focusItem(rows.at(-1));
      case 'Enter':
        event.preventDefault();
        return open(id);
      case 'Delete':
        event.preventDefault();
        return actions.deletePage(id);
      case 'Insert':
      case '+':
        event.preventDefault();
        return actions.createPage(id);
    }
  }

  return {
    setRows: () => list.setItems(ctx.rows),
    row: (id) => list.row(id),
  };
}
