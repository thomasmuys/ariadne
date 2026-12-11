/**
 * Where a task sits in its status. Positions are sort keys with room
 * between them, so a move writes one row: the moved task takes a position
 * between its new neighbours. Only when two neighbours sit next to each
 * other is the column spread out again. The host and the app both place
 * tasks with these, so a move shown at once matches the host's answer.
 */

/** The room left between tasks when a column is spread out. */
export const POSITION_STEP = 1024;

/** Past this, positions are spread out again before they lose precision. */
const POSITION_LIMIT = 2 ** 50;

/**
 * A position between `before` and `after` (either missing at an end of the
 * column, both in an empty one), or undefined when there is no room and the
 * column needs `spreadPositions`.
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
  return Math.abs(position) > POSITION_LIMIT ? undefined : position;
}

/** The position of the task at `index` in a column spread out again. */
export const spreadPosition = (index: number): number => index * POSITION_STEP;

/**
 * Where a task goes when it moves to `index` among `others` (the tasks of
 * its new status without it, in order): its position, and the new position
 * of each other task that had to move to make room (none, usually).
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
  others.forEach((task, each) => {
    const position = spreadPosition(each < at ? each : each + 1);
    if (task.position !== position) shifted.set(task.id, position);
  });
  return { position: spreadPosition(at), shifted };
}
