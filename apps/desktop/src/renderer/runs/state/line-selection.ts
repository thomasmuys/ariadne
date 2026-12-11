import { diffLineRef, type DiffPart } from '@ariadne/contracts';

/**
 * Lines picked in one file's diff to comment on: from `anchor`, where the
 * pick started, to `focus`, where it is now. Both are indexes into the
 * file's lines, and always on lines a comment can go on.
 */
export interface LineSelection {
  file: number;
  anchor: number;
  focus: number;
}

/** The picked lines, first to last. */
export function selectedRange({
  anchor,
  focus,
}: LineSelection): [number, number] {
  return anchor <= focus ? [anchor, focus] : [focus, anchor];
}

/** Whether a comment can go on line `index`: a changed or context line. */
export function commentable(part: DiffPart, index: number): boolean {
  const line = part.lines[index];
  return line !== undefined && diffLineRef(line) !== null;
}

/**
 * The next line a comment can go on from `index`, `step` lines at a time
 * (1 down, -1 up), skipping hunk headers; `index` itself at either end.
 * `limit` is how many lines are drawn.
 */
export function stepLine(
  part: DiffPart,
  index: number,
  step: 1 | -1,
  limit: number,
): number {
  for (let at = index + step; at >= 0 && at < limit; at += step)
    if (commentable(part, at)) return at;
  return index;
}

/** The first line a comment can go on, from the top or the bottom. */
export function edgeLine(
  part: DiffPart,
  from: 'start' | 'end',
  limit: number,
): number | undefined {
  const count = Math.min(limit, part.lines.length);
  for (let i = 0; i < count; i += 1) {
    const at = from === 'start' ? i : count - 1 - i;
    if (commentable(part, at)) return at;
  }
  return undefined;
}

/** What the picked lines become as a comment's place. */
export function selectionPlace(part: DiffPart, selection: LineSelection) {
  const [start, end] = selectedRange(selection);
  const from = diffLineRef(part.lines[start]!);
  const to = diffLineRef(part.lines[end]!);
  if (!from || !to) throw new Error('A comment goes on changed lines.');
  return { path: part.path, from, to };
}
