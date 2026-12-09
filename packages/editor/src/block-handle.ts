import { Extension, type Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import {
  NodeSelection,
  Plugin,
  PluginKey,
  Selection,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state';
import { dropPoint } from '@tiptap/pm/transform';
import type { EditorView } from '@tiptap/pm/view';
import { yUndoPluginKey } from '@tiptap/y-tiptap';

/** Dispatches a move as its own undo step, apart from typing around it. */
function dispatchMove(view: EditorView, tr: Transaction): void {
  const undo = yUndoPluginKey.getState(view.state)?.undoManager;
  undo?.stopCapturing();
  view.dispatch(tr);
  undo?.stopCapturing();
}

const LISTS = new Set(['bulletList', 'orderedList', 'taskList']);

/**
 * Moves the block the selection is in one place up (-1) or down (1) among
 * its neighbours: the list item it is in when that item can move, otherwise
 * the top-level block (or blocks, when the selection spans several). Returns
 * the transaction, or undefined when nothing can move that way.
 *
 * Only the neighbour is taken out and put back on the other side, so the
 * moved blocks keep their identity in the shared document: edits arriving
 * from elsewhere, and spots remembered inside them, stay with them.
 */
export function moveBlockTr(
  state: EditorState,
  dir: -1 | 1,
): Transaction | undefined {
  const { selection } = state;
  const { $from, $to } = selection;
  const blockNode =
    selection instanceof NodeSelection && selection.node.isBlock;
  // Candidate parents, innermost first: each list the selection is inside,
  // then the page itself.
  const depths: number[] = [];
  if (blockNode) {
    depths.push($from.depth);
  } else {
    for (let d = $from.sharedDepth($to.pos); d >= 0; d--) {
      if (d === 0 || LISTS.has($from.node(d).type.name)) depths.push(d);
    }
  }
  for (const depth of depths) {
    const parent = $from.node(depth);
    const first = $from.index(depth);
    // A block selection ends after its node; a text range ends inside one.
    const last = blockNode ? first : $to.index(depth);
    const start = depth === 0 ? 0 : $from.start(depth);
    const neighbour = dir < 0 ? first - 1 : last + 1;
    if (neighbour < 0 || neighbour >= parent.childCount) continue;
    const offsetOf = (index: number) => {
      let pos = start;
      for (let i = 0; i < index; i++) pos += parent.child(i).nodeSize;
      return pos;
    };
    const other = parent.child(neighbour);
    const otherFrom = offsetOf(neighbour);
    const tr = state.tr.delete(otherFrom, otherFrom + other.nodeSize);
    // Up: the neighbour goes after the moved blocks. Down: before them.
    const at = tr.mapping.map(offsetOf(dir < 0 ? last + 1 : first));
    tr.insert(at, other);
    // Inserting at a selected block's start pushes the selection past it.
    if (dir > 0 && blockNode) {
      tr.setSelection(NodeSelection.create(tr.doc, at + other.nodeSize));
    }
    return tr.scrollIntoView();
  }
  return undefined;
}

/** Moves the block the selection is in; true when it moved. */
export function moveBlock(editor: Editor, dir: -1 | 1): boolean {
  const tr = moveBlockTr(editor.state, dir);
  if (!tr) return false;
  dispatchMove(editor.view, tr);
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

/**
 * What dragging the top-level block at `pos` takes along: a heading brings
 * its section (the blocks up to the next heading of the same or a higher
 * level); any other block goes alone.
 */
export function dragRange(
  doc: PMNode,
  pos: number,
): { from: number; to: number } {
  const node = doc.nodeAt(pos);
  if (!node) return { from: pos, to: pos };
  let to = pos + node.nodeSize;
  if (node.type.name === 'heading') {
    const level = Number(node.attrs.level) || 1;
    for (let i = doc.resolve(to).index(0); i < doc.childCount; i++) {
      const next = doc.child(i);
      if (
        next.type.name === 'heading' &&
        (Number(next.attrs.level) || 1) <= level
      ) {
        break;
      }
      to += next.nodeSize;
    }
  }
  return { from: pos, to };
}

/**
 * Moves the top-level blocks in `[from, to)` to where a drop at `target`
 * lands (the line ProseMirror shows while dragging), at top level. Returns undefined when that is where they already are.
 */
export function moveRangeTr(
  state: EditorState,
  range: { from: number; to: number },
  target: number,
): Transaction | undefined {
  const { doc } = state;
  const slice = doc.slice(range.from, range.to);
  const clamped = Math.min(Math.max(target, 0), doc.content.size);
  // Where ProseMirror's drop line shows it, so the block lands there.
  const $target = doc.resolve(dropPoint(doc, clamped, slice) ?? clamped);
  // The nearest boundary between top-level blocks.
  let at = $target.pos;
  if ($target.depth > 0) {
    const before = $target.before(1);
    const after = $target.after(1);
    at = $target.pos - before <= after - $target.pos ? before : after;
  }
  if (at >= range.from && at <= range.to) return undefined;
  const { content } = slice;
  const tr = state.tr.delete(range.from, range.to);
  const insertAt = tr.mapping.map(at);
  tr.insert(insertAt, content);
  tr.setSelection(
    content.childCount === 1
      ? NodeSelection.create(tr.doc, insertAt)
      : Selection.near(tr.doc.resolve(insertAt + 1)),
  );
  return tr.scrollIntoView();
}

const handleKey = new PluginKey('blockHandle');

/**
 * A grip that appears beside the block under the mouse. Dragging it moves
 * the block (a heading takes its section along); clicking it selects the
 * block.
 */
function handlePlugin(): Plugin {
  /** The blocks a handle is dragging, so a drop knows it is ours. */
  let drag: { from: number; to: number } | undefined;
  return new Plugin({
    key: handleKey,
    view(view) {
      const host = view.dom.parentElement;
      host?.classList.add('has-block-handle');
      const handle = document.createElement('div');
      handle.className = 'block-handle';
      handle.setAttribute('draggable', 'true');
      handle.hidden = true;
      // Moving blocks by keyboard is Alt+Shift+Up/Down; the grip is for mice.
      handle.setAttribute('aria-hidden', 'true');
      handle.title =
        'Drag to move (a heading takes its section). Click to select. Alt+Shift+↑/↓ moves too.';
      host?.append(handle);
      let block: { pos: number; dom: HTMLElement } | undefined;
      let lastY: number | undefined;
      let frame = 0;

      const hide = () => {
        handle.hidden = true;
        block = undefined;
      };

      const show = (y: number) => {
        if (!host || !view.editable || drag) return;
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

      // Layout is read at most once a frame, however fast the mouse moves.
      const onMove = (event: MouseEvent) => {
        lastY = event.clientY;
        if (frame) return;
        frame = requestAnimationFrame(() => {
          frame = 0;
          if (lastY !== undefined) show(lastY);
        });
      };
      const onLeave = (event: MouseEvent) => {
        if (!host?.contains(event.relatedTarget as Node | null)) {
          lastY = undefined;
          hide();
        }
      };
      host?.addEventListener('mousemove', onMove);
      host?.addEventListener('mouseleave', onLeave);

      handle.addEventListener('click', () => {
        if (!block || !view.state.doc.nodeAt(block.pos)) return;
        // Selected, it can be copied, deleted or moved with the keyboard.
        const selection = NodeSelection.create(view.state.doc, block.pos);
        view.dispatch(view.state.tr.setSelection(selection));
        view.focus();
      });

      handle.addEventListener('dragstart', (event) => {
        const dom = block?.dom;
        if (!block || !dom || !event.dataTransfer) {
          event.preventDefault();
          return;
        }
        const range = dragRange(view.state.doc, block.pos);
        const slice = view.state.doc.slice(range.from, range.to);
        const { dom: html, text } = view.serializeForClipboard(slice);
        event.dataTransfer.clearData();
        event.dataTransfer.setData('text/html', html.innerHTML);
        event.dataTransfer.setData('text/plain', text);
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setDragImage(dom, 0, 0);
        drag = range;
        // ProseMirror shows the drop line for this and passes the drop to
        // `handleDrop` below, which does the move.
        view.dragging = { slice, move: false };
        handle.classList.add('dragging');
      });

      // The drop (if any) has already happened by `dragend`. A cancelled drag
      // must not leave anything set, or the next outside drop would be taken
      // for this one.
      const endDrag = () => {
        handle.classList.remove('dragging');
        if (drag) view.dragging = null;
        drag = undefined;
        hide();
      };
      handle.addEventListener('dragend', endDrag);
      document.addEventListener('drop', endDrag);

      return {
        update(_view, previous) {
          // Blocks moved or changed size: place the grip again.
          if (previous.doc.eq(view.state.doc) || drag) return;
          if (handle.hidden || lastY === undefined) hide();
          else show(lastY);
        },
        destroy() {
          cancelAnimationFrame(frame);
          host?.removeEventListener('mousemove', onMove);
          host?.removeEventListener('mouseleave', onLeave);
          host?.classList.remove('has-block-handle');
          document.removeEventListener('drop', endDrag);
          handle.remove();
        },
      };
    },
    props: {
      handleDrop(view, event) {
        if (!drag) return false;
        const range = drag;
        drag = undefined;
        view.dragging = null;
        event.preventDefault();
        const found = view.posAtCoords({
          left: event.clientX,
          top: event.clientY,
        });
        const tr = found && moveRangeTr(view.state, range, found.pos);
        if (tr) dispatchMove(view, tr);
        view.focus();
        return true;
      },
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
