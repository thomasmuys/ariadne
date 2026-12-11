import { describe, expect, it } from 'vitest';
import { layoutColumns, niceScale, roundedTop } from './bar-layout.ts';

describe('niceScale', () => {
  it('goes past the largest value in round steps', () => {
    expect(niceScale(264)).toEqual({ max: 300, ticks: [0, 100, 200, 300] });
    expect(niceScale(4_730_000_000)).toEqual({
      max: 6e9,
      ticks: [0, 2e9, 4e9, 6e9],
    });
  });

  it('steps by 2.5 and 5 too, without float noise', () => {
    expect(niceScale(0.7)).toEqual({ max: 0.75, ticks: [0, 0.25, 0.5, 0.75] });
    expect(niceScale(14)).toEqual({ max: 15, ticks: [0, 5, 10, 15] });
  });

  it('gives nothing to show a scale of 0 to 1', () => {
    expect(niceScale(0)).toEqual({ max: 1, ticks: [0, 1] });
    expect(niceScale(Number.NaN)).toEqual({ max: 1, ticks: [0, 1] });
  });
});

describe('layoutColumns', () => {
  const box = { left: 40, top: 0, width: 400, height: 100 };

  it('stacks the series from the bottom with a gap between parts', () => {
    const [column] = layoutColumns([[50, 30]], { max: 100, ticks: [] }, box);
    expect(column).toMatchObject({ bandX: 40, bandWidth: 400, barWidth: 28 });
    expect(column?.barX).toBe(226);
    expect(column?.segments).toEqual([
      { series: 0, y: 50, height: 50, top: false },
      // From 80 down to 50, less the 2 px gap above the first part.
      { series: 1, y: 20, height: 28, top: true },
    ]);
  });

  it('leaves out empty parts and rounds the top of what is left', () => {
    const [column] = layoutColumns([[0, 40, 0]], { max: 100, ticks: [] }, box);
    expect(column?.segments).toEqual([
      { series: 1, y: 60, height: 40, top: true },
    ]);
  });

  it('names about six columns, always the newest', () => {
    const columns = Array.from({ length: 30 }, () => [1]);
    const labelled = layoutColumns(columns, { max: 1, ticks: [] }, box)
      .map((column, at) => (column.labelled ? at : -1))
      .filter((at) => at >= 0);
    expect(labelled).toEqual([4, 9, 14, 19, 24, 29]);
  });

  it('keeps narrow bars apart when there are many columns', () => {
    const columns = Array.from({ length: 90 }, () => [1]);
    const [first] = layoutColumns(columns, { max: 1, ticks: [] }, box);
    expect(first?.bandWidth).toBeCloseTo(4.444, 3);
    expect(first?.barWidth).toBeCloseTo(2.444, 3);
  });
});

describe('roundedTop', () => {
  it('rounds the top corners only, no more than the bar allows', () => {
    expect(roundedTop({ x: 0, y: 10, width: 20, height: 30 }, 4)).toBe(
      'M0 40 V14 Q0 10 4 10 H16 Q20 10 20 14 V40 Z',
    );
    expect(roundedTop({ x: 0, y: 0, width: 6, height: 2 }, 4)).toBe(
      'M0 2 V2 Q0 0 2 0 H4 Q6 0 6 2 V2 Z',
    );
  });
});
