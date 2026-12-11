import { Extension, Node, type Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import {
  NodeSelection,
  Plugin,
  PluginKey,
  TextSelection,
  type Transaction,
} from '@tiptap/pm/state';
import type { NodeView } from '@tiptap/pm/view';
import { ySyncPluginKey } from '@tiptap/y-tiptap';
import {
  COLUMN_LIST_NODE,
  COLUMN_NODE,
  columnShare,
  MAX_COLUMNS,
  MIN_COLUMN_SHARE,
  moveSidewaysTr,
  normalizeColumns,
  touchedBy,
  removeEmptyColumnTr,
} from './column-moves.ts';
import { oneUndoStep } from './undo-step.ts';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    columns: {
      /**
       * Turns the top-level line the cursor is on into `count` columns: the
       * line goes in the first, the others start empty.
       */
      setColumns: (count: number) => ReturnType;
    };
  }
}

/**
 * The page itself: blocks, and rows of columns between them. Columns are
 * kept out of the `block` group so they can't go inside a list, a callout
 * or another column.
 */
export const PageDocument = Node.create({
  name: 'doc',
  topNode: true,
  content: `(block | ${COLUMN_LIST_NODE})+`,
});

/**
 * Blocks side by side. A `columnList` sits at the top of the page (never
 * inside another block, so columns never nest) and holds two to five
 * columns of ordinary blocks. Each column may store its width as a share
 * of the row; without one the row splits evenly.
 */
export const ColumnList = Node.create({
  name: COLUMN_LIST_NODE,
  // One column is allowed while an edit is under way; the tidy step below
  // turns it back into normal blocks.
  content: `${COLUMN_NODE}+`,
  isolating: true,

  parseHTML() {
    return [{ tag: 'div[data-type="columns"]' }];
  },

  renderHTML() {
    // The outer box is what the narrow-window rule measures.
    return [
      'div',
      { 'data-type': 'columns', class: 'column-list' },
      ['div', { class: 'column-row' }, 0],
    ];
  },

  addCommands() {
    return {
      setColumns:
        (count) =>
        ({ tr, dispatch, state }) => {
          const { $from } = tr.selection;
          if ($from.depth !== 1 || !$from.parent.isTextblock) return false;
          const columns = Math.min(Math.max(Math.round(count), 2), MAX_COLUMNS);
          if (!dispatch) return true;
          const { schema } = state;
          const column = schema.nodes[COLUMN_NODE]!;
          const pos = $from.before(1);
          const line = $from.parent;
          const list = schema.nodes[COLUMN_LIST_NODE]!.create(null, [
            column.create(null, line),
            ...Array.from({ length: columns - 1 }, () =>
              column.create(null, schema.nodes.paragraph!.create()),
            ),
          ]);
          tr.replaceWith(pos, pos + line.nodeSize, list);
          // Somewhere to go on writing below the columns.
          const after = pos + list.nodeSize;
          if (after === tr.doc.content.size) {
            tr.insert(after, schema.nodes.paragraph!.create());
          }
          tr.setSelection(
            TextSelection.create(tr.doc, pos + 3 + $from.parentOffset),
          );
          return true;
        },
    };
  },
});

/** One column of a `columnList`: ordinary blocks, with a width handle. */
export const Column = Node.create({
  name: COLUMN_NODE,
  content: 'block+',
  isolating: true,
  defining: true,

  addAttributes() {
    return {
      width: {
        default: null,
        parseHTML: (element) =>
          columnShare(Number(element.getAttribute('data-width'))),
        renderHTML: ({ width }) => {
          const share = columnShare(width);
          return share === null ? {} : { 'data-width': String(share) };
        },
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="column"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', { ...HTMLAttributes, 'data-type': 'column' }, 0];
  },

  addNodeView() {
    return ({ node, getPos, editor }) =>
      columnView(node, () => getPos(), editor);
  },
});

/** How far one arrow key press moves a column's edge. */
const KEY_STEP = 0.05;

/**
 * A column: its blocks, and a handle on its right edge that resizes it and
 * the column after it, by drag or by arrow keys. Widths change on screen
 * while dragging and are stored once, on release, as one undo step.
 */
function columnView(
  initial: PMNode,
  getPos: () => number | undefined,
  editor: Editor,
) {
  const dom = document.createElement('div');
  dom.className = 'column';
  dom.dataset.type = 'column';
  const content = document.createElement('div');
  content.className = 'column-content';
  const handle = document.createElement('div');
  handle.className = 'column-resize';
  handle.contentEditable = 'false';
  handle.tabIndex = 0;
  handle.setAttribute('role', 'separator');
  handle.setAttribute('aria-orientation', 'vertical');
  handle.setAttribute('aria-label', 'Column width');
  handle.setAttribute('aria-valuemin', String(MIN_COLUMN_SHARE * 100));
  handle.setAttribute('aria-valuemax', String(100 - MIN_COLUMN_SHARE * 100));
  handle.title = 'Drag to resize the columns (or use ← →)';
  dom.append(content, handle);

  /** The row this column is in, and its place in it. */
  const place = () => {
    const pos = getPos();
    if (pos === undefined) return undefined;
    const $pos = editor.state.doc.resolve(pos);
    const list = $pos.parent;
    if (list.type.name !== COLUMN_LIST_NODE) return undefined;
    return { list, start: $pos.start(), index: $pos.index() };
  };

  /** The columns of this row on screen. */
  const columnsOnScreen = () =>
    [...(dom.parentElement?.children ?? [])].filter(
      (child): child is HTMLElement =>
        child instanceof HTMLElement && child.classList.contains('column'),
    );

  const draw = (node: PMNode) => {
    dom.style.flexGrow = String(columnShare(node.attrs.width) ?? 1);
    const at = place();
    const share = at ? rowShares(at.list)[at.index] : undefined;
    if (share !== undefined) {
      handle.setAttribute('aria-valuenow', String(Math.round(share * 100)));
    }
  };
  draw(initial);

  /** Stores `shares` as the row's widths, as one undo step. */
  const store = (shares: number[]) => {
    const at = place();
    if (!at || !editor.isEditable) return;
    if (at.list.childCount !== shares.length) return;
    const tr = editor.state.tr;
    at.list.forEach((_column, offset, i) => {
      tr.setNodeAttribute(at.start + offset, 'width', round(shares[i]!));
    });
    oneUndoStep(editor, () => editor.view.dispatch(tr));
  };

  handle.addEventListener('pointerdown', (event) => {
    const at = place();
    if (event.button !== 0 || !editor.isEditable || !at) return;
    const columns = columnsOnScreen();
    if (columns.length !== at.list.childCount) return;
    if (at.index >= columns.length - 1) return;
    event.preventDefault();
    dragEdge(handle, event, {
      columns,
      index: at.index,
      start: rowShares(at.list),
      store,
    });
  });

  handle.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      editor.commands.focus();
      return;
    }
    const step =
      event.key === 'ArrowLeft'
        ? -KEY_STEP
        : event.key === 'ArrowRight'
          ? KEY_STEP
          : 0;
    const at = place();
    if (!step || !editor.isEditable || !at) return;
    if (at.index >= at.list.childCount - 1) return;
    event.preventDefault();
    const shares = rowShares(at.list);
    store(resizedShares(shares, at.index, shares[at.index]! + step));
    // The row is redrawn in place; keep the keyboard on the handle.
    if (handle.isConnected && document.activeElement !== handle) {
      handle.focus();
    }
  });

  const view: NodeView = {
    dom,
    contentDOM: content,
    update: (updated) => {
      if (updated.type.name !== COLUMN_NODE) return false;
      draw(updated);
      return true;
    },
    ignoreMutation: (mutation) =>
      mutation.type !== 'selection' &&
      (handle.contains(mutation.target) ||
        (mutation.target === dom && mutation.type === 'attributes')),
    stopEvent: (event) => handle.contains(event.target as globalThis.Node),
  };
  return view;
}

/** Each column's share of the row: the stored widths, or an even split. */
export function rowShares(list: PMNode): number[] {
  const shares: (number | null)[] = [];
  list.forEach((column) => shares.push(columnShare(column.attrs.width)));
  if (shares.every((share): share is number => share !== null)) return shares;
  return shares.map(() => 1 / Math.max(list.childCount, 1));
}

/**
 * The shares after moving the edge between column `index` and the next so
 * that column `index` takes `share`. Only those two change, and neither
 * gets narrower than the least a column may be.
 */
export function resizedShares(
  shares: number[],
  index: number,
  share: number,
): number[] {
  const pair = shares[index]! + shares[index + 1]!;
  const next = [...shares];
  next[index] = clamp(share, MIN_COLUMN_SHARE, pair - MIN_COLUMN_SHARE);
  next[index + 1] = pair - next[index];
  return next;
}

/**
 * Follows a drag of the edge after column `index`: the row changes on
 * screen as the pointer moves, and `store` keeps the widths on release.
 */
function dragEdge(
  handle: HTMLElement,
  event: PointerEvent,
  {
    columns,
    index,
    start,
    store,
  }: {
    columns: HTMLElement[];
    index: number;
    start: number[];
    store: (shares: number[]) => void;
  },
): void {
  handle.setPointerCapture(event.pointerId);
  handle.classList.add('resizing');
  const startX = event.clientX;
  const total =
    columns.reduce((sum, c) => sum + c.getBoundingClientRect().width, 0) || 1;
  let shares = start;
  const move = (moved: PointerEvent) => {
    const share = start[index]! + (moved.clientX - startX) / total;
    shares = resizedShares(start, index, share);
    columns.forEach((column, i) => {
      column.style.flexGrow = String(shares[i]);
    });
  };
  const end = () => {
    handle.removeEventListener('pointermove', move);
    handle.removeEventListener('pointerup', end);
    handle.removeEventListener('pointercancel', end);
    handle.classList.remove('resizing');
    if (shares !== start) store(shares);
  };
  handle.addEventListener('pointermove', move);
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

/** A share rounded to a tenth of a percent, so stored widths stay short. */
function round(share: number): number {
  return Math.round(share * 1000) / 1000;
}

/**
 * Alt+Shift+Left or Right, with a cursor or a selected block only: over
 * selected text the keys keep extending it by words (Option+Shift on a
 * Mac).
 */
function sideways(editor: Editor, dir: -1 | 1) {
  const { selection } = editor.state;
  if (!selection.empty && !(selection instanceof NodeSelection)) {
    return undefined;
  }
  return moveSidewaysTr(editor.state, dir);
}

const tidyKey = new PluginKey('columnTidy');

/**
 * Keeps columns whole after the user's own edits: a row down to one column
 * becomes normal blocks again, and widths reset when a column comes or
 * goes. Changes that arrive from other windows are left alone, so two
 * windows never both tidy the same row (each would add the blocks again).
 */
function tidyPlugin(): Plugin {
  return new Plugin({
    key: tidyKey,
    appendTransaction(transactions, _old, state) {
      const maps = transactions.flatMap((tr) => {
        const sync = tr.getMeta(ySyncPluginKey) as
          { isChangeOrigin?: boolean } | undefined;
        const own = !sync?.isChangeOrigin;
        return tr.mapping.maps.map((map) => ({ map, own }));
      });
      const touched = touchedBy(maps);
      if (touched.length === 0) return null;
      const tr = state.tr;
      return normalizeColumns(tr, touched) ? tr : null;
    },
  });
}

/**
 * Columns: the nodes, tidying, Alt+Shift+Left/Right to move a block across
 * columns (or beside the block above), and Backspace to remove an empty
 * column.
 */
export const Columns = [
  PageDocument,
  ColumnList,
  Column,
  Extension.create({
    name: 'columnKeys',
    // Ahead of the editor's own Backspace, which would otherwise take an
    // empty column's line out of it.
    priority: 110,

    addKeyboardShortcuts() {
      const run = (tr: Transaction | undefined) => {
        if (!tr) return false;
        oneUndoStep(this.editor, () => this.editor.view.dispatch(tr));
        return true;
      };
      return {
        'Alt-Shift-ArrowLeft': () => run(sideways(this.editor, -1)),
        'Alt-Shift-ArrowRight': () => run(sideways(this.editor, 1)),
        Backspace: () => run(removeEmptyColumnTr(this.editor.state)),
      };
    },

    addProseMirrorPlugins() {
      return [tidyPlugin()];
    },
  }),
];
