/** Which rows of a long list to draw, worked out from row heights alone. */

/** Rows `start` (included) to `end` (left out). */
export interface Span {
  start: number;
  end: number;
}

/** A row to draw, or a run of rows left out that a spacer stands in for. */
export type Segment =
  { kind: 'row'; index: number } | { kind: 'gap'; height: number };

/**
 * The rows whose box crosses the band from `top` to `bottom`, both measured
 * from the top of the first row.
 */
export function spanAt(
  heights: readonly number[],
  top: number,
  bottom: number,
): Span {
  let offset = 0;
  let start = -1;
  for (let index = 0; index < heights.length; index += 1) {
    if (offset >= bottom)
      return { start: start < 0 ? index : start, end: index };
    offset += heights[index] ?? 0;
    if (start < 0 && offset > top) start = index;
  }
  return { start: start < 0 ? heights.length : start, end: heights.length };
}

/**
 * The rows of `span` and the `kept` rows (keyboard focus, a drag) in order,
 * with one gap for each run of rows between them, as tall as those rows.
 */
export function segments(
  heights: readonly number[],
  span: Span,
  kept: Iterable<number>,
): Segment[] {
  const drawn = new Set<number>();
  for (let index = span.start; index < span.end; index += 1) drawn.add(index);
  for (const index of kept) {
    if (index >= 0 && index < heights.length) drawn.add(index);
  }
  const out: Segment[] = [];
  let next = 0;
  const gapTo = (end: number) => {
    let height = 0;
    for (let index = next; index < end; index += 1) {
      height += heights[index] ?? 0;
    }
    if (end > next) out.push({ kind: 'gap', height });
  };
  for (const index of [...drawn].sort((a, b) => a - b)) {
    gapTo(index);
    out.push({ kind: 'row', index });
    next = index + 1;
  }
  gapTo(heights.length);
  return out;
}
