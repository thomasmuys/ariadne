// Telling a leak from a cache filling up (#1087): memory read after each
// round of the same work, garbage collected first. A cache or a lazily
// built index grows once, in the first rounds or in one step; a leak keeps
// growing by about the same amount every round.

/** Readings at each end of a stretch that are averaged by their median. */
const ENDS = 3;

/** How a series of memory readings grew, in the unit of the readings. */
export interface Growth {
  /**
   * The growth per round both halves after the warm-up show: the smaller
   * of the two. One step (a cache filled once) lands in one half only.
   */
  perRound: number;
  firstHalf: number;
  secondHalf: number;
  /** The last reading less the first one after the warm-up. */
  total: number;
}

const median = (values: readonly number[]): number => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
};

/** Growth per round over `stretch`, its ends taken as medians against noise. */
function rate(stretch: readonly number[]): number {
  const start = median(stretch.slice(0, ENDS));
  const end = median(stretch.slice(-ENDS));
  // The medians sit at the middle of each end, ENDS - 1 rounds in from the ends.
  return (end - start) / (stretch.length - ENDS);
}

/**
 * How `readings` (one per round, the same work each round) grew after the
 * first `warmUp` rounds. Needs at least `4 * ENDS` readings after the
 * warm-up, so each half has two ends apart.
 */
export function steadyGrowth(
  readings: readonly number[],
  warmUp: number,
): Growth {
  const kept = readings.slice(warmUp);
  if (kept.length < 4 * ENDS) {
    throw new Error(
      `Need ${4 * ENDS} readings after the warm-up, got ${kept.length}`,
    );
  }
  const half = Math.ceil(kept.length / 2);
  // The halves share the middle reading, so no round falls between them.
  const firstHalf = rate(kept.slice(0, half));
  const secondHalf = rate(kept.slice(half - 1));
  return {
    perRound: Math.min(firstHalf, secondHalf),
    firstHalf,
    secondHalf,
    total: kept.at(-1)! - kept[0]!,
  };
}
