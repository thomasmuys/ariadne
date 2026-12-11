/**
 * Where a task sits in its status, or a page among its siblings. Positions
 * are sort keys with room between them, so a move writes one row: the moved
 * item takes a position between its new neighbours. Only when two
 * neighbours sit next to each other are the items around them spread out
 * again, as few as give room. The host and the app both place tasks with
 * these, so a move shown at once matches the host's answer; pages are
 * placed by the host alone.
 */

/** The room between items at the ends of a list and in a fresh spread. */
export const POSITION_STEP = 2 ** 20;

/** The least room a spread leaves between items. */
const MIN_ROOM = 2 ** 12;

/** Past this, positions are spread out again before they lose precision. */
const POSITION_LIMIT = 2 ** 50;

const inRange = (position: number) => Math.abs(position) <= POSITION_LIMIT;

/**
 * A position between `before` and `after` (either missing at an end of the
 * list, both in an empty one), or undefined when there is no room and
 * `placeAt` has to spread items out.
 */
export function positionBetween(
  before: number | undefined,
  after: number | undefined,
): number | undefined {
  let position: number;
  if (before === undefined && after === undefined) position = 0;
  else if (before === undefined) position = (after ?? 0) - POSITION_STEP;
  else if (after === undefined) position = before + POSITION_STEP;
  else if (after - before < 2) return undefined;
  else position = before + Math.floor((after - before) / 2);
  return inRange(position) ? position : undefined;
}

/**
 * Where an item goes when it moves to `index` among `others` (the items of
 * its new list without it, in order): its position, and the new position
 * of each other item that had to move to make room. That is none while
 * there is room; otherwise the items nearest the index, in a window that
 * doubles until it has room enough, up to the whole column.
 */
export function placeAt(
  others: readonly { id: string; position: number }[],
  index: number,
): { position: number; shifted: Map<string, number> } {
  const at = Math.max(0, Math.min(index, others.length));
  const shifted = new Map<string, number>();
  const between = positionBetween(
    others[at - 1]?.position,
    others[at]?.position,
  );
  if (between !== undefined) return { position: between, shifted };
  for (let reach = 1; ; reach *= 2) {
    const from = Math.max(0, at - reach);
    const to = Math.min(others.length, at + reach);
    const spread = spreadBetween(
      others[from - 1]?.position,
      others[to]?.position,
      to - from + 1,
    );
    if (!spread) continue;
    const window = others.slice(from, to);
    window.forEach((item, each) => {
      const position = spread(from + each < at ? each : each + 1);
      if (item.position !== position) shifted.set(item.id, position);
    });
    return { position: spread(at - from), shifted };
  }
}

/**
 * Positions for `count` items between `low` and `high` (either missing at
 * an end of the list), by their order; undefined without room enough.
 * With both missing there is always room.
 */
function spreadBetween(
  low: number | undefined,
  high: number | undefined,
  count: number,
): ((each: number) => number) | undefined {
  let first: number;
  let room = POSITION_STEP;
  if (low === undefined && high === undefined) first = 0;
  else if (low === undefined) first = (high ?? 0) - count * room;
  else if (high === undefined) first = low + room;
  else {
    room = Math.floor((high - low) / (count + 1));
    first = low + room;
    if (room < MIN_ROOM) return undefined;
  }
  const last = first + (count - 1) * room;
  if (low === undefined && high === undefined) return (each) => each * room;
  if (!inRange(first) || !inRange(last)) return undefined;
  return (each) => first + each * room;
}
