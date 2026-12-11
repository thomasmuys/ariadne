/**
 * Where a task sits in its status. Positions are sort keys with room
 * between them, so a move writes one row: the moved task takes a position
 * between its new neighbours. Only when two neighbours sit next to each
 * other are the tasks around them spread out again, as few as give room.
 * The host and the app both place tasks with these, so a move shown at once
 * matches the host's answer.
 */

/** The room between tasks at the ends of a column and in a fresh spread. */
export const POSITION_STEP = 2 ** 20;

/** The least room a spread leaves between tasks. */
const MIN_ROOM = 2 ** 12;

/** Past this, positions are spread out again before they lose precision. */
const POSITION_LIMIT = 2 ** 50;

const inRange = (position: number) => Math.abs(position) <= POSITION_LIMIT;

/**
 * A position between `before` and `after` (either missing at an end of the
 * column, both in an empty one), or undefined when there is no room and
 * `placeAt` has to spread tasks out.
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
 * Where a task goes when it moves to `index` among `others` (the tasks of
 * its new status without it, in order): its position, and the new position
 * of each other task that had to move to make room. That is none while
 * there is room; otherwise the tasks nearest the index, in a window that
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
    window.forEach((task, each) => {
      const position = spread(from + each < at ? each : each + 1);
      if (task.position !== position) shifted.set(task.id, position);
    });
    return { position: spread(at - from), shifted };
  }
}

/**
 * Positions for `count` tasks between `low` and `high` (either missing at
 * an end of the column), by their order; undefined without room enough.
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
