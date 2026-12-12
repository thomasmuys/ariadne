import { Extension, type Editor } from '@tiptap/core';
import type { Node as PMNode } from '@tiptap/pm/model';
import {
  NodeSelection,
  Plugin,
  PluginKey,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state';
import { dropPoint } from '@tiptap/pm/transform';
import type { EditorView } from '@tiptap/pm/view';
import { yUndoPluginKey } from '@tiptap/y-tiptap';
import {
  COLUMN_LIST_NODE,
  COLUMN_NODE,
  canDropBeside,
  columnSpot,
  holdsColumns,
  moveBlocksTr,
  moveOutOfColumnTr,
  placeBesideTr,
  type Side,
} from './column-moves.ts';

/** Dispatches a move as its own undo step, apart from typing around it. */
function dispatchMove(view: EditorView, tr: Transaction): void {
  const undo = yUndoPluginKey.getState(view.state)?.undoManager;
  undo?.stopCapturing();
  view.dispatch(tr);
  undo?.stopCapturing();
}

/** Blocks that hold blocks which Alt+Shift+Up/Down moves among. */
const LISTS = new Set(['bulletList', 'orderedList', 'taskList', COLUMN_NODE]);

/**
 * The parents whose blocks a move could swap, innermost first: each list or
 * column the selection is inside, then the page itself; for a selected
 * block, only its parent.
 */
function candidateDepths({ selection }: EditorState): number[] {
  const { $from, $to } = selection;
  if (selection instanceof NodeSelection && selection.node.isBlock) {
    return [$from.depth];
  }
  const depths: number[] = [];
  for (let d = $from.sharedDepth($to.pos); d >= 0; d--) {
    if (d === 0 || LISTS.has($from.node(d).type.name)) depths.push(d);
  }
  return depths;
}

/**
 * Moves the block the selection is in one place up (-1) or down (1) among
 * its neighbours: the list item it is in when that item can move, otherwise
 * the block in its column or at the top of the page (or blocks, when the
 * selection spans several). At a column's first or last block it moves out
 * of the columns, above or below them. Returns the transaction, or
 * undefined when nothing can move that way.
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
  for (const depth of candidateDepths(state)) {
    const parent = $from.node(depth);
    const first = $from.index(depth);
    // A block selection ends after its node; a text range ends inside one.
    const last = blockNode ? first : $to.index(depth);
    const start = depth === 0 ? 0 : $from.start(depth);
    const neighbour = dir < 0 ? first - 1 : last + 1;
    if (neighbour < 0 || neighbour >= parent.childCount) {
      if (parent.type.name !== COLUMN_NODE) continue;
      const spot = columnSpot(state);
      return spot && moveOutOfColumnTr(state, spot, dir);
    }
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

/** A block on screen: its position and element. */
export interface ShownBlock {
  pos: number;
  dom: HTMLElement;
}

/**
 * The child of `parent` (which starts at `start`) at a height on screen.
 * Margins between blocks belong to the block below; below the last block
 * is still the last block.
 */
function childAtY(
  view: EditorView,
  parent: PMNode,
  start: number,
  y: number,
): ShownBlock | undefined {
  let pos = start;
  for (let i = 0; i < parent.childCount; i++) {
    const node = parent.child(i);
    const dom = view.nodeDOM(pos);
    if (dom instanceof HTMLElement) {
      const rect = dom.getBoundingClientRect();
      if (y < rect.bottom || i === parent.childCount - 1) {
        return y >= rect.top - 16 || i === 0 ? { pos, dom } : undefined;
      }
    }
    pos += node.nodeSize;
  }
  return undefined;
}

/** The top-level block at a height on screen: its position and element. */
export function blockAtY(view: EditorView, y: number): ShownBlock | undefined {
  return childAtY(view, view.state.doc, 0, y);
}

/**
 * How far left of a block its grip reaches (the grip sits 24 to 6 px left
 * of it): the strip the pointer crosses on its way from the text to the
 * grip, which must keep the grip on screen.
 */
export const GRIP_GUTTER = 32;

/**
 * The block under a point: a top-level block, or in a row of columns the
 * block of the column nearest `x` at that height. With `gutter`, the strip
 * that wide left of each column counts as inside it, so a point on a
 * column's grip finds that column, not the one before it.
 */
export function blockAt(
  view: EditorView,
  x: number,
  y: number,
  gutter = 0,
): ShownBlock | undefined {
  const top = blockAtY(view, y);
  const list = top && view.state.doc.nodeAt(top.pos);
  if (!top || list?.type.name !== COLUMN_LIST_NODE) return top;
  let nearest: { pos: number; column: PMNode; distance: number } | undefined;
  list.forEach((column, offset) => {
    const pos = top.pos + 1 + offset;
    const dom = view.nodeDOM(pos);
    if (!(dom instanceof HTMLElement)) return;
    const rect = dom.getBoundingClientRect();
    const distance = Math.max(rect.left - gutter - x, 0, x - rect.right);
    if (!nearest || distance < nearest.distance) {
      nearest = { pos, column, distance };
    }
  });
  if (!nearest) return top;
  return childAtY(view, nearest.column, nearest.pos + 1, y);
}

/**
 * What dragging the block at `pos` takes along: a heading brings its
 * section (the blocks after it, in the same column or page, up to the next
 * heading of the same or a higher level); any other block goes alone.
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
    const $pos = doc.resolve(pos);
    const parent = $pos.parent;
    for (let i = $pos.index() + 1; i < parent.childCount; i++) {
      const next = parent.child(i);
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
 * Moves the blocks in `[from, to)` to where a drop at `target` lands (the
 * line ProseMirror shows while dragging): between blocks of a column when
 * it is in one, else at the top of the page. Columns themselves only move
 * at the top. Returns undefined when that is where they already are.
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
  const movingColumns = holdsColumns(slice.content);
  // The column the drop is in, if any: its blocks are the ones to land among.
  let depth = 0;
  for (let d = $target.depth; d > 0 && !movingColumns; d--) {
    if ($target.node(d).type.name === COLUMN_NODE) {
      depth = d;
      break;
    }
  }
  // The nearest boundary between blocks at that level.
  let at = $target.pos;
  if ($target.depth > depth) {
    const before = $target.before(depth + 1);
    const after = $target.after(depth + 1);
    at = $target.pos - before <= after - $target.pos ? before : after;
  }
  return moveBlocksTr(state, range, at);
}

/**
 * Where a dragged block would go beside another, while the pointer is near
 * the left or right edge of a block: the block and the side. Undefined over
 * the middle of a block, where a drop moves it up or down as usual.
 */
function besideTarget(
  view: EditorView,
  drag: { from: number; to: number },
  x: number,
  y: number,
): { pos: number; side: Side; rect: DOMRect } | undefined {
  const found = blockAt(view, x, y);
  if (!found) return undefined;
  const rect = found.dom.getBoundingClientRect();
  // Edge zones a quarter of the block wide at most. The left one starts a
  // little inside, as a drag from the grip passes just left of every block.
  const zone = Math.min(96, rect.width / 4);
  const side: Side | undefined =
    x > rect.right - zone
      ? 'right'
      : x >= rect.left + 8 && x < rect.left + zone
        ? 'left'
        : undefined;
  if (!side) return undefined;
  // Only where the drop can really go.
  if (!canDropBeside(view.state, drag, found.pos)) return undefined;
  return { pos: found.pos, side, rect };
}

const handleKey = new PluginKey('blockHandle');

/**
 * The upright line that shows where a block dropped beside another goes,
 * in place of ProseMirror's level drop line.
 */
function besideMarker(view: EditorView) {
  const host = view.dom.parentElement;
  const marker = document.createElement('div');
  marker.className = 'column-drop-marker';
  marker.hidden = true;
  host?.append(marker);
  return {
    show(beside: { side: Side; rect: DOMRect } | undefined): void {
      host?.classList.toggle('drop-beside', !!beside);
      marker.hidden = !beside;
      if (!beside || !host) return;
      const hostRect = host.getBoundingClientRect();
      const { rect, side } = beside;
      const x = side === 'left' ? rect.left - 6 : rect.right + 4;
      marker.style.left = `${x - hostRect.left}px`;
      marker.style.top = `${rect.top - hostRect.top}px`;
      marker.style.height = `${rect.height}px`;
    },
    remove(): void {
      host?.classList.remove('drop-beside');
      marker.remove();
    },
  };
}

/**
 * The grip sits left of the text, outside the editor's box, so the pointer
 * leaves the editor before it reaches the grip. In the strip the grip is
 * in, the grip stays (following the block at the pointer's height, through
 * `move`) until the pointer moves on (`out`) or comes back. The strip is
 * watched from the document rather than covered, so whatever lies under it
 * keeps its own clicks.
 */
function gutterWatch(
  host: HTMLElement | null,
  shown: () => boolean,
  move: (event: MouseEvent) => void,
  out: () => void,
): { onLeave: (event: MouseEvent) => void; stop: () => void } {
  const inGutter = (x: number, y: number) => {
    if (!host) return false;
    const rect = host.getBoundingClientRect();
    return (
      x >= rect.left - GRIP_GUTTER &&
      x < rect.left &&
      y >= rect.top &&
      y < rect.bottom
    );
  };
  let watching = false;
  const stop = () => {
    if (!watching) return;
    watching = false;
    document.removeEventListener('mousemove', onGutterMove);
    document.removeEventListener('mouseout', onWindowOut);
    window.removeEventListener('blur', leave);
  };
  const leave = () => {
    stop();
    out();
  };
  // Out of the window from the strip: no move will come to end the watch.
  function onWindowOut(event: MouseEvent): void {
    if (!event.relatedTarget) leave();
  }
  function onGutterMove(event: MouseEvent): void {
    // Back over the editor or the grip: their own listeners take over.
    if (host?.contains(event.target as Node | null)) return stop();
    if (!inGutter(event.clientX, event.clientY)) return leave();
    move(event);
  }
  const onLeave = (event: MouseEvent) => {
    if (host?.contains(event.relatedTarget as Node | null)) return;
    if (shown() && inGutter(event.clientX, event.clientY)) {
      if (!watching) {
        watching = true;
        document.addEventListener('mousemove', onGutterMove);
        document.addEventListener('mouseout', onWindowOut);
        window.addEventListener('blur', leave);
      }
      return;
    }
    leave();
  };
  return { onLeave, stop };
}

/**
 * A grip that appears beside the block under the mouse. Dragging it moves
 * the block (a heading takes its section along); clicking it selects the
 * block.
 */
function handlePlugin(): Plugin {
  /** The blocks a handle is dragging, so a drop knows it is ours. */
  let drag: { from: number; to: number } | undefined;
  /** Shows or hides the marker for a drop beside a block, while dragging. */
  let markBeside: (event: DragEvent | undefined) => void = () => {};
  return new Plugin({
    key: handleKey,
    view(view) {
      const host = view.dom.parentElement;
      host?.classList.add('has-block-handle');
      const handle = document.createElement('div');
      handle.className = 'block-handle';
      handle.setAttribute('draggable', 'true');
      handle.hidden = true;
      // Moving blocks by keyboard is Alt+Shift+arrows; the grip is for mice.
      handle.setAttribute('aria-hidden', 'true');
      handle.title =
        'Drag to move (a heading takes its section), or to the side of a block for columns. Click to select. Alt+Shift+arrows move too.';
      const marker = besideMarker(view);
      host?.append(handle);
      let block: ShownBlock | undefined;
      let last: { x: number; y: number } | undefined;
      let frame = 0;

      const hide = () => {
        handle.hidden = true;
        block = undefined;
      };

      const show = ({ x, y }: { x: number; y: number }) => {
        if (!host || drag) return;
        if (!view.editable) return hide();
        const found = blockAt(view, x, y, GRIP_GUTTER);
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

      markBeside = (event) => {
        marker.show(
          event && drag
            ? besideTarget(view, drag, event.clientX, event.clientY)
            : undefined,
        );
      };

      // Layout is read at most once a frame, however fast the mouse moves.
      const onMove = (event: MouseEvent) => {
        // On the grip it stays with its block: the pointer is there to use it.
        if (event.target === handle) return;
        last = { x: event.clientX, y: event.clientY };
        if (frame) return;
        frame = requestAnimationFrame(() => {
          frame = 0;
          if (last) show(last);
        });
      };

      const gutter = gutterWatch(
        host,
        () => !handle.hidden,
        onMove,
        () => {
          last = undefined;
          hide();
        },
      );
      host?.addEventListener('mousemove', onMove);
      host?.addEventListener('mouseleave', gutter.onLeave);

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
        markBeside(undefined);
        hide();
      };
      handle.addEventListener('dragend', endDrag);
      document.addEventListener('drop', endDrag);

      return {
        update(_view, previous) {
          // Blocks moved or changed size: place the grip again.
          if (previous.doc.eq(view.state.doc) || drag) return;
          if (handle.hidden || !last) hide();
          else show(last);
        },
        destroy() {
          cancelAnimationFrame(frame);
          gutter.stop();
          host?.removeEventListener('mousemove', onMove);
          host?.removeEventListener('mouseleave', gutter.onLeave);
          host?.classList.remove('has-block-handle');
          document.removeEventListener('drop', endDrag);
          markBeside = () => {};
          handle.remove();
          marker.remove();
        },
      };
    },
    props: {
      handleDrop(view, event) {
        if (!drag) return false;
        const range = drag;
        drag = undefined;
        view.dragging = null;
        markBeside(undefined);
        event.preventDefault();
        const beside = besideTarget(view, range, event.clientX, event.clientY);
        const found = view.posAtCoords({
          left: event.clientX,
          top: event.clientY,
        });
        const tr = beside
          ? placeBesideTr(view.state, range, beside)
          : found && moveRangeTr(view.state, range, found.pos);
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
        dragover: (_view, event) => {
          if (drag) markBeside(event);
          return false;
        },
        dragleave: (view, event) => {
          if (!view.dom.contains(event.relatedTarget as Node | null)) {
            markBeside(undefined);
          }
          return false;
        },
      },
    },
  });
}

/**
 * Block handles beside each block, and Alt+Shift+Up/Down to move the block
 * the cursor is in. Columns add Alt+Shift+Left/Right (columns.ts).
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
