import type { Fragment, Node as PMNode, Schema } from '@tiptap/pm/model';
import type { StepMap } from '@tiptap/pm/transform';
import {
  NodeSelection,
  Selection,
  TextSelection,
  type EditorState,
  type Transaction,
} from '@tiptap/pm/state';

/*
 * Columns are a `columnList` at the top of the page holding two or more
 * `column`s, each holding ordinary blocks. These are the moves that make,
 * fill and empty them, as plain transactions so tests can check them
 * without a screen.
 */

export const COLUMN_LIST_NODE = 'columnList';
export const COLUMN_NODE = 'column';

/** The most columns side by side; past this a page gets too narrow to read. */
export const MAX_COLUMNS = 5;

/** The narrowest a column may be dragged, as a share of the row. */
export const MIN_COLUMN_SHARE = 0.1;

/** A run of sibling blocks, from the start of the first to the end of the last. */
export interface BlockRange {
  from: number;
  to: number;
}

/** Which side of a block another goes to. */
export type Side = 'left' | 'right';

/** A column's stored width (a share of the row), or null for an even split. */
export function columnShare(value: unknown): number | null {
  return typeof value === 'number' && value > 0 && value <= 1 ? value : null;
}

/** Whether `content` holds columns, which cannot go inside a column. */
export function holdsColumns(content: Fragment): boolean {
  let found = false;
  content.forEach((node) => {
    if (node.type.name === COLUMN_LIST_NODE) found = true;
  });
  return found;
}

/**
 * Deletes the blocks in `range`. When they are all a column holds, the
 * column goes too, since a column cannot be empty.
 */
function deleteBlocks(tr: Transaction, range: BlockRange): void {
  const $from = tr.doc.resolve(range.from);
  const whole =
    $from.parent.type.name === COLUMN_NODE &&
    range.from === $from.start() &&
    range.to === $from.end();
  if (whole) tr.delete($from.before(), $from.after());
  else tr.delete(range.from, range.to);
}

/** A stretch of the document a change touched, in its latest positions. */
export interface Touched {
  from: number;
  to: number;
}

/**
 * The stretches that the changes in `maps` touched, in positions after the
 * last of them. Only maps with `own` set count; the others only move the
 * stretches along.
 */
export function touchedBy(
  maps: readonly { map: StepMap; own: boolean }[],
): Touched[] {
  let touched: Touched[] = [];
  for (const { map, own } of maps) {
    touched = touched.map(({ from, to }) => ({
      from: map.map(from, -1),
      to: map.map(to, 1),
    }));
    if (!own) continue;
    map.forEach((_oldStart, _oldEnd, newStart, newEnd) => {
      touched.push({ from: newStart, to: newEnd });
    });
  }
  return touched;
}

/**
 * Tidies the rows of columns that `touched` reaches: a row down to one
 * column turns back into normal blocks, and widths are cleared once some
 * column has none (a column added or removed), so the row splits evenly.
 * Rows nobody here changed are left alone, so two windows never both tidy
 * the same row (each would add its blocks again). Without `touched`, the
 * transaction's own steps say what changed. True when it changed anything.
 */
export function normalizeColumns(
  tr: Transaction,
  touched: Touched[] = touchedBy(
    tr.mapping.maps.map((map) => ({ map, own: true })),
  ),
): boolean {
  const lists: { pos: number; node: PMNode }[] = [];
  tr.doc.forEach((node, pos) => {
    if (node.type.name !== COLUMN_LIST_NODE) return;
    const end = pos + node.nodeSize;
    if (touched.some(({ from, to }) => from <= end && to >= pos)) {
      lists.push({ pos, node });
    }
  });
  let changed = false;
  // From the end, so earlier positions stay right.
  for (const { pos, node } of lists.reverse()) {
    if (node.childCount <= 1) {
      const column = node.firstChild;
      if (column && column.childCount > 0) {
        // Lifting keeps the blocks themselves, so the cursor stays in them.
        const $start = tr.doc.resolve(pos + 2);
        const $end = tr.doc.resolve(pos + node.nodeSize - 2);
        const range = $start.blockRange($end);
        if (range) tr.lift(range, 0);
        else tr.replaceWith(pos, pos + node.nodeSize, column.content);
      } else {
        tr.delete(pos, pos + node.nodeSize);
      }
      changed = true;
      continue;
    }
    const shares: (number | null)[] = [];
    node.forEach((column) => shares.push(columnShare(column.attrs.width)));
    const total = shares.reduce<number>((sum, share) => sum + (share ?? 0), 0);
    // Widths hold only while every column has one and they fill the row.
    const valid =
      shares.every((share) => share !== null) && Math.abs(total - 1) < 0.02;
    if (!valid && shares.some((share) => share !== null)) {
      clearWidths(tr, pos);
      changed = true;
    }
  }
  return changed;
}

/** Sets every column of the list at `listPos` back to an even split. */
function clearWidths(tr: Transaction, listPos: number): void {
  const list = tr.doc.nodeAt(listPos);
  if (list?.type.name !== COLUMN_LIST_NODE) return;
  list.forEach((column, offset) => {
    if (column.attrs.width !== null) {
      tr.setNodeAttribute(listPos + 1 + offset, 'width', null);
    }
  });
}

/** Where the selection sat inside a range, to put it back after a move. */
interface KeptSelection {
  anchor: number;
  head: number;
  node: boolean;
}

/** The selection's offsets from `range.from`, when it lies inside the range. */
function keepSelection(
  state: EditorState,
  range: BlockRange,
): KeptSelection | undefined {
  const { from, to, anchor, head } = state.selection;
  if (from < range.from || to > range.to) return undefined;
  return {
    anchor: anchor - range.from,
    head: head - range.from,
    node: state.selection instanceof NodeSelection,
  };
}

/**
 * Selects the moved blocks now at `at`: the same spot inside them when the
 * selection was there before, else the block itself (or near the blocks).
 */
function selectMoved(
  tr: Transaction,
  at: number,
  content: Fragment,
  kept: KeptSelection | undefined,
): void {
  const max = tr.doc.content.size;
  if (kept && !kept.node) {
    const anchor = Math.min(at + kept.anchor, max);
    const head = Math.min(at + kept.head, max);
    tr.setSelection(
      TextSelection.between(tr.doc.resolve(anchor), tr.doc.resolve(head)),
    );
    return;
  }
  tr.setSelection(
    content.childCount === 1
      ? NodeSelection.create(tr.doc, at)
      : Selection.near(tr.doc.resolve(Math.min(at + 1, max))),
  );
}

/** A block to put others beside, and the side. */
export interface Beside {
  /** Where the block starts: at the top of the page or in a column. */
  pos: number;
  side: Side;
}

/**
 * Whether blocks in `range` may go beside the block at `pos`: it is not
 * one of them, not itself columns, and at the top or in a column; and
 * what is moved holds no columns.
 */
function canPlaceBeside(
  state: EditorState,
  range: BlockRange,
  pos: number,
): boolean {
  const { doc } = state;
  const target = doc.nodeAt(pos);
  if (!target || target.type.name === COLUMN_LIST_NODE) return false;
  if (pos >= range.from && pos < range.to) return false;
  const { content } = doc.slice(range.from, range.to);
  if (content.childCount === 0 || holdsColumns(content)) return false;
  const $pos = doc.resolve(pos);
  return $pos.depth === 0 || $pos.parent.type.name === COLUMN_NODE;
}

/**
 * Whether a drop beside the block at `pos` can go there, cheaply enough
 * to ask on every move of a drag: `placeBesideTr` has the final word.
 */
export function besideAvailability(
  state: EditorState,
  range: BlockRange,
  pos: number,
): 'allowed' | 'full' | undefined {
  if (!canPlaceBeside(state, range, pos)) return undefined;
  const $pos = state.doc.resolve(pos);
  if ($pos.depth === 0) return 'allowed';
  // A full row takes no more, unless the move empties one of its columns.
  const list = $pos.node($pos.depth - 1);
  if (list.childCount < MAX_COLUMNS) return 'allowed';
  const $from = state.doc.resolve(range.from);
  const freesColumn =
    $from.parent.type.name === COLUMN_NODE &&
    $from.node($from.depth - 1) === list &&
    range.from === $from.start() &&
    range.to === $from.end();
  return freesColumn ? 'allowed' : 'full';
}

/**
 * Moves the blocks in `range` to a new column beside the block at
 * `beside.pos`. Beside a block at the top of the page, the two become
 * columns; beside a block inside a column, a column is added next to that
 * one. Undefined when that can't be done: the target is being moved,
 * columns would go inside columns, or the row already has the most
 * columns. With `keep`, the selection stays where it was in the moved
 * blocks.
 */
export function placeBesideTr(
  state: EditorState,
  range: BlockRange,
  { pos: target, side }: Beside,
  { keep = false }: { keep?: boolean } = {},
): Transaction | undefined {
  if (!canPlaceBeside(state, range, target)) return undefined;
  const { content } = state.doc.slice(range.from, range.to);
  const inColumn = state.doc.resolve(target).depth > 0;
  const kept = keep ? keepSelection(state, range) : undefined;
  const { column, columnList } = nodeTypes(state.schema);

  const tr = state.tr;
  deleteBlocks(tr, range);
  const at = tr.mapping.map(target);
  const $at = tr.doc.resolve(at);
  const moved = column.create(null, content);
  let movedAt: number;
  if (inColumn) {
    const list = $at.node($at.depth - 1);
    if (list.childCount >= MAX_COLUMNS) return undefined;
    const insertAt = side === 'left' ? $at.before() : $at.after();
    tr.insert(insertAt, moved);
    clearWidths(tr, $at.before($at.depth - 1));
    movedAt = insertAt + 1;
  } else {
    const node = tr.doc.nodeAt(at)!;
    const beside = column.create(null, node);
    const columns = side === 'left' ? [moved, beside] : [beside, moved];
    tr.replaceWith(at, at + node.nodeSize, columnList.create(null, columns));
    movedAt = at + 2 + (side === 'left' ? 0 : beside.nodeSize);
  }
  selectMoved(tr, movedAt, content, kept);
  normalizeColumns(tr);
  return tr.scrollIntoView();
}

/**
 * Moves the blocks in `range` to `at`, a boundary between blocks (top level
 * or inside a column), keeping the selection on them when `keep` is set and
 * it was there; otherwise the moved block is selected.
 */
export function moveBlocksTr(
  state: EditorState,
  range: BlockRange,
  at: number,
  { keep = false }: { keep?: boolean } = {},
): Transaction | undefined {
  if (at >= range.from && at <= range.to) return undefined;
  const { content } = state.doc.slice(range.from, range.to);
  const kept = keep ? keepSelection(state, range) : undefined;
  const tr = state.tr;
  deleteBlocks(tr, range);
  const insertAt = tr.mapping.map(at);
  tr.insert(insertAt, content);
  selectMoved(tr, insertAt, content, kept);
  normalizeColumns(tr);
  return tr.scrollIntoView();
}

/** The column the selection is in, and the blocks of it the selection covers. */
interface ColumnSpot {
  /** Depth of the column. */
  depth: number;
  range: BlockRange;
  /** Index of the first and last covered block in the column. */
  first: number;
  last: number;
}

/** The column holding the selection, if it is inside one. */
export function columnSpot(state: EditorState): ColumnSpot | undefined {
  const { selection } = state;
  const { $from, $to } = selection;
  const shared = $from.sharedDepth($to.pos);
  for (let depth = shared; depth > 0; depth--) {
    if ($from.node(depth).type.name !== COLUMN_NODE) continue;
    // A selected block whose parent is this column.
    const nodeHere =
      selection instanceof NodeSelection && $from.depth === depth;
    const first = $from.index(depth);
    const last = nodeHere ? first : $to.index(depth);
    const column = $from.node(depth);
    let from = $from.start(depth);
    for (let i = 0; i < first; i++) from += column.child(i).nodeSize;
    let to = from;
    for (let i = first; i <= last; i++) to += column.child(i).nodeSize;
    return { depth, range: { from, to }, first, last };
  }
  return undefined;
}

/**
 * Alt+Shift+Left or Right. In a column, moves the blocks the selection is
 * in to the column on that side, at the same height, or out into a new
 * column at the edge. At the top of the page, puts the block beside the one
 * above it, as columns. Keeps the cursor where it was in the moved text.
 */
export function moveSidewaysTr(
  state: EditorState,
  dir: -1 | 1,
): Transaction | undefined {
  const spot = columnSpot(state);
  const side: Side = dir < 0 ? 'left' : 'right';
  if (!spot) return besideAboveTr(state, side);
  const { $from } = state.selection;
  const listDepth = spot.depth - 1;
  const list = $from.node(listDepth);
  const index = $from.index(listDepth);
  const neighbour = index + dir;
  if (neighbour < 0 || neighbour >= list.childCount) {
    // At the edge: a column of its own there, unless it is one already.
    const column = list.child(index);
    if (spot.first === 0 && spot.last === column.childCount - 1) {
      return undefined;
    }
    // Beside a block of this column that stays behind.
    const target = spot.first > 0 ? $from.start(spot.depth) : spot.range.to;
    return placeBesideTr(
      state,
      spot.range,
      { pos: target, side },
      { keep: true },
    );
  }
  let at = $from.start(listDepth);
  for (let i = 0; i < neighbour; i++) at += list.child(i).nodeSize;
  const other = list.child(neighbour);
  // Same height: the same place among the other column's blocks.
  at += 1;
  for (let i = 0; i < Math.min(spot.first, other.childCount); i++) {
    at += other.child(i).nodeSize;
  }
  return moveBlocksTr(state, spot.range, at, { keep: true });
}

/** The top-level blocks the selection covers. */
function topRange(state: EditorState): BlockRange | undefined {
  const { selection, doc } = state;
  const { $from, $to } = selection;
  if ($from.depth === 0 && !(selection instanceof NodeSelection)) {
    return undefined;
  }
  const first = $from.index(0);
  const last =
    selection instanceof NodeSelection && $from.depth === 0
      ? first
      : $to.index(0);
  let from = 0;
  for (let i = 0; i < first; i++) from += doc.child(i).nodeSize;
  let to = from;
  for (let i = first; i <= last; i++) to += doc.child(i).nodeSize;
  return { from, to };
}

/** Puts the top-level block the selection is in beside the block above it. */
function besideAboveTr(
  state: EditorState,
  side: Side,
): Transaction | undefined {
  const range = topRange(state);
  if (!range || range.from === 0) return undefined;
  const above = state.doc.resolve(range.from).nodeBefore;
  if (!above) return undefined;
  const abovePos = range.from - above.nodeSize;
  let target = abovePos;
  if (above.type.name === COLUMN_LIST_NODE) {
    // Beside the outer column of the row above: a new column at that end.
    const column = side === 'left' ? above.firstChild! : above.lastChild!;
    const columnPos =
      side === 'left'
        ? abovePos + 1
        : abovePos + above.nodeSize - 1 - column.nodeSize;
    target = columnPos + 1;
  }
  return placeBesideTr(state, range, { pos: target, side }, { keep: true });
}

/**
 * Moves the blocks the selection covers in a column out of the columns, to
 * just above (-1) or below (1) them. For Alt+Shift+Up/Down at a column's
 * first or last block.
 */
export function moveOutOfColumnTr(
  state: EditorState,
  spot: ColumnSpot,
  dir: -1 | 1,
): Transaction | undefined {
  const { $from } = state.selection;
  const listDepth = spot.depth - 1;
  const at = dir < 0 ? $from.before(listDepth) : $from.after(listDepth);
  return moveBlocksTr(state, spot.range, at, { keep: true });
}

/**
 * Removes the empty column the cursor is in (one empty line), for
 * Backspace. Columns down to one turn back into normal blocks. The cursor
 * goes to the end of the column before, or the start of the one after.
 */
export function removeEmptyColumnTr(
  state: EditorState,
): Transaction | undefined {
  const { selection } = state;
  if (!selection.empty) return undefined;
  const { $from } = selection;
  const depth = $from.depth - 1;
  if (depth < 1 || $from.node(depth).type.name !== COLUMN_NODE) {
    return undefined;
  }
  const column = $from.node(depth);
  if (column.childCount !== 1 || $from.parent.content.size > 0) {
    return undefined;
  }
  const before = $from.before(depth);
  const tr = state.tr.delete(before, $from.after(depth));
  const index = $from.index(depth - 1);
  const $near = tr.doc.resolve(Math.min(before, tr.doc.content.size));
  tr.setSelection(Selection.near($near, index > 0 ? -1 : 1));
  normalizeColumns(tr);
  return tr.scrollIntoView();
}

/** The two column node types, which the page editor's schema always has. */
function nodeTypes(schema: Schema) {
  return {
    column: schema.nodes[COLUMN_NODE]!,
    columnList: schema.nodes[COLUMN_LIST_NODE]!,
  };
}
