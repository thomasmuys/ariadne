import { describe, expect, it } from 'vitest';
import { steadyGrowth } from './growth.ts';

/** Readings around `base` with a repeating wobble of `noise`. */
const series = (
  length: number,
  value: (round: number) => number,
  noise = 0,
): number[] =>
  Array.from(
    { length },
    (_, round) => value(round) + noise * [0, 1, -1, 0.5][round % 4]!,
  );

describe('steady growth', () => {
  it('finds a leak that adds the same every round', () => {
    const growth = steadyGrowth(
      series(30, (round) => 1000 + 50 * round, 20),
      5,
    );
    expect(growth.perRound).toBeCloseTo(50, -1);
    expect(growth.firstHalf).toBeCloseTo(50, -1);
    expect(growth.secondHalf).toBeCloseTo(50, -1);
    expect(growth.total).toBeGreaterThan(1000);
  });

  it('leaves out a cache filled once, in the warm-up or in one step', () => {
    const warm = steadyGrowth(
      series(30, (round) => (round < 3 ? 100 * round : 5000), 20),
      5,
    );
    expect(Math.abs(warm.perRound)).toBeLessThan(5);
    const step = steadyGrowth(
      series(30, (round) => (round < 20 ? 1000 : 6000), 20),
      5,
    );
    // The step shows in one half only.
    expect(Math.max(step.firstHalf, step.secondHalf)).toBeGreaterThan(200);
    expect(Math.abs(step.perRound)).toBeLessThan(5);
  });

  it('reads flat memory with noise as no growth', () => {
    const growth = steadyGrowth(
      series(30, () => 1000, 200),
      5,
    );
    expect(Math.abs(growth.perRound)).toBeLessThan(20);
  });

  it('needs enough readings after the warm-up', () => {
    expect(() =>
      steadyGrowth(
        series(16, () => 1),
        5,
      ),
    ).toThrow(/Need 12/);
  });
});
