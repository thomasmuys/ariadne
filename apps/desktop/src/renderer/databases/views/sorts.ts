import type { DatabaseSort, Property } from '@ariadne/contracts';
import { fieldOf } from '@ariadne/database';

/* A view's sorts (#997) as pure rules: in words, and moved. */

/** A sort in words: “Minutes, descending”. */
export function sortText(
  properties: readonly Property[],
  sort: DatabaseSort,
): string | undefined {
  const field = fieldOf(properties, sort.property);
  return field && `${field.name}, ${sort.direction}`;
}

/** `sorts` with the one at `from` moved by `step`, if it can move. */
export function movedSort(
  sorts: readonly DatabaseSort[],
  from: number,
  step: -1 | 1,
): DatabaseSort[] {
  const to = from + step;
  const moving = sorts[from];
  if (!moving || to < 0 || to >= sorts.length) return [...sorts];
  const rest = sorts.filter((_, at) => at !== from);
  rest.splice(to, 0, moving);
  return rest;
}
