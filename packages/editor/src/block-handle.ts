import { Extension, type Editor } from '@tiptap/core';
import { Fragment, type Node as PMNode } from '@tiptap/pm/model';
import {
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

const LISTS = new Set(['bulletList', 'orderedList', 'taskList']);

/**
 * Moves the block the selection is in one place up (-1) or down (1) among
 * its neighbours: the list item it is in when that item can move, otherwise
 * the top-level block (or blocks, when the selection spans several). Returns
 * the transaction, or undefined when nothing can move that way.
 */
export function moveBlockTr(
  state: EditorState,
  dir: -1 | 1,
): Transaction | undefined {
  const { selection } = state;
  const { $from, $to } = selection;
  // Candidate parents, innermost first: each list the selection is inside,
  // then the page itself.
  const depths: number[] = [];
  if (selection instanceof NodeSelection) {
    depths.push($from.depth);
  } else {
    for (let d = $from.sharedDepth($to.pos); d >= 0; d--) {
      if (d === 0 || LISTS.has($from.node(d).type.name)) depths.push(d);
    }
  }
  for (const depth of depths) {
    const parent = $from.node(depth);
    const first = $from.index(depth);
    // A node selection ends after its node; a text range ends inside one.
    const last = selection instanceof NodeSelection ? first : $to.index(depth);
    const start = depth === 0 ? 0 : $from.start(depth);
    const neighbour = dir < 0 ? first - 1 : last + 1;
    if (neighbour < 0 || neighbour >= parent.childCount) continue;
    const offsetOf = (index: number) => {
      let pos = start;
      for (let i = 0; i < index; i++) pos += parent.child(i).nodeSize;
      return pos;
    };
    const moved: PMNode[] = [];
    for (let i = first; i <= last; i++) moved.push(parent.child(i));
    const other = parent.child(neighbour);
    const from = offsetOf(Math.min(first, neighbour));
    const to = offsetOf(Math.max(last, neighbour) + 1);
    const nodes = dir < 0 ? [...moved, other] : [other, ...moved];
    const shift = dir * other.nodeSize;
    const tr = state.tr.replaceWith(from, to, Fragment.fromArray(nodes));
    if (selection instanceof NodeSelection) {
      tr.setSelection(NodeSelection.create(tr.doc, selection.from + shift));
    } else if (selection instanceof TextSelection) {
      tr.setSelection(
        TextSelection.create(
          tr.doc,
          selection.anchor + shift,
          selection.head + shift,
        ),
      );
    } else {
      tr.setSelection(Selection.near(tr.doc.resolve(selection.from + shift)));
    }
    return tr.scrollIntoView();
  }
  return undefined;
}

/** Moves the block the selection is in; true when it moved. */
export function moveBlock(editor: Editor, dir: -1 | 1): boolean {
  const tr = moveBlockTr(editor.state, dir);
  if (!tr) return false;
  editor.view.dispatch(tr);
  return true;
}

/** The top-level block at a height on screen: its position and element. */
export function blockAtY(
  view: EditorView,
  y: number,
): { pos: number; dom: HTMLElement } | undefined {
  const { doc } = view.state;
  let pos = 0;
  for (let i = 0; i < doc.childCount; i++) {
    const node = doc.child(i);
    const dom = view.nodeDOM(pos);
    if (dom instanceof HTMLElement) {
      const rect = dom.getBoundingClientRect();
      // Margins between blocks belong to the block below.
      if (y < rect.bottom || i === doc.childCount - 1) {
        return y >= rect.top - 16 || i === 0 ? { pos, dom } : undefined;
      }
    }
    pos += node.nodeSize;
  }
  return undefined;
}

const handleKey = new PluginKey('blockHandle');

/**
 * A grip that appears beside the block under the mouse. Dragging it moves
 * the block; clicking it selects the block.
 */
function handlePlugin(): Plugin {
  return new Plugin({
    key: handleKey,
    view(view) {
      const host = view.dom.parentElement;
      const handle = document.createElement('div');
      handle.className = 'block-handle';
      handle.setAttribute('draggable', 'true');
      handle.hidden = true;
      // Moving blocks by keyboard is Alt+Shift+Up/Down; the grip is for mice.
      handle.setAttribute('aria-hidden', 'true');
      handle.title = 'Drag to move. Click to select. Alt+Shift+↑/↓ moves too.';
      host?.append(handle);
      let block: { pos: number; dom: HTMLElement } | undefined;
      let dragged: unknown;

      const hide = () => {
        handle.hidden = true;
        block = undefined;
      };

      const show = (y: number) => {
        if (!host || !view.editable || view.dragging) return;
        const found = blockAtY(view, y);
        if (!found) return hide();
        block = found;
        const hostRect = host.getBoundingClientRect();
        const rect = found.dom.getBoundingClientRect();
        const style = getComputedStyle(found.dom);
        const line = parseFloat(style.lineHeight) || 24;
        const top =
          rect.top -
          hostRect.top +
          (parseFloat(style.paddingTop) || 0) +
          Math.min(line, rect.height) / 2;
        handle.hidden = false;
        handle.style.top = `${top}px`;
        handle.style.left = `${rect.left - hostRect.left}px`;
      };

      const onMove = (event: MouseEvent) => show(event.clientY);
      const onLeave = (event: MouseEvent) => {
        if (!host?.contains(event.relatedTarget as Node | null)) hide();
      };
      host?.addEventListener('mousemove', onMove);
      host?.addEventListener('mouseleave', onLeave);

      /** Selects the block, so it can be dragged, copied or deleted. */
      const select = (): NodeSelection | undefined => {
        if (!block) return undefined;
        const node = view.state.doc.nodeAt(block.pos);
        if (!node) return undefined;
        const selection = NodeSelection.create(view.state.doc, block.pos);
        view.dispatch(view.state.tr.setSelection(selection));
        return selection;
      };

      handle.addEventListener('click', () => {
        if (select()) view.focus();
      });

      handle.addEventListener('dragstart', (event) => {
        const dom = block?.dom;
        const selection = select();
        if (!selection || !dom || !event.dataTransfer) {
          event.preventDefault();
          return;
        }
        const slice = selection.content();
        const { dom: html, text } = view.serializeForClipboard(slice);
        event.dataTransfer.clearData();
        event.dataTransfer.setData('text/html', html.innerHTML);
        event.dataTransfer.setData('text/plain', text);
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setDragImage(dom, 0, 0);
        // ProseMirror's own drop handling moves the slice when it sees this.
        view.dragging = { slice, move: true };
        dragged = view.dragging;
        handle.classList.add('dragging');
      });

      // The drop (if any) has already happened by `dragend`. A cancelled drag
      // must not leave `dragging` set, or the next outside drop would move
      // this block instead of inserting what was dropped.
      const endDrag = () => {
        handle.classList.remove('dragging');
        if (dragged && view.dragging === dragged) view.dragging = null;
        dragged = undefined;
        hide();
      };
      handle.addEventListener('dragend', endDrag);
      document.addEventListener('drop', endDrag);

      return {
        update(_view, previous) {
          // Blocks moved or changed size: place it again on the next move.
          if (!previous.doc.eq(view.state.doc) && !dragged) hide();
        },
        destroy() {
          host?.removeEventListener('mousemove', onMove);
          host?.removeEventListener('mouseleave', onLeave);
          document.removeEventListener('drop', endDrag);
          handle.remove();
        },
      };
    },
    props: {
      handleDOMEvents: {
        // Typing hides the grip until the mouse moves again.
        keydown: (view) => {
          const handle = view.dom.parentElement?.querySelector<HTMLElement>(
            ':scope > .block-handle',
          );
          if (handle) handle.hidden = true;
          return false;
        },
      },
    },
  });
}

/**
 * Block handles beside each block, and Alt+Shift+Up/Down to move the block
 * the cursor is in.
 */
export const BlockHandle = Extension.create({
  name: 'blockHandle',

  addKeyboardShortcuts() {
    return {
      'Alt-Shift-ArrowUp': () => moveBlock(this.editor, -1),
      'Alt-Shift-ArrowDown': () => moveBlock(this.editor, 1),
    };
  },

  addProseMirrorPlugins() {
    return [handlePlugin()];
  },
});
