import { describe, expect, it } from 'vitest';
import { segments, spanAt } from './rows-in-view.ts';

const even = (count: number, height = 10) =>
  Array.from({ length: count }, () => height);

describe('rows in view', () => {
  it('takes the rows that cross the band', () => {
    expect(spanAt(even(100), 0, 50)).toEqual({ start: 0, end: 5 });
    // A row cut by either edge still counts.
    expect(spanAt(even(100), 95, 205)).toEqual({ start: 9, end: 21 });
    expect(spanAt([10, 50, 10, 10], 15, 61)).toEqual({ start: 1, end: 3 });
  });

  it('takes nothing when the band is past either end', () => {
    expect(spanAt(even(10), 200, 400)).toEqual({ start: 10, end: 10 });
    expect(spanAt(even(10), -400, -200)).toEqual({ start: 0, end: 0 });
    expect(spanAt([], 0, 100)).toEqual({ start: 0, end: 0 });
  });

  it('stands a gap as tall as the rows it replaces on each side', () => {
    expect(segments(even(10), { start: 4, end: 6 }, [])).toEqual([
      { kind: 'gap', height: 40 },
      { kind: 'row', index: 4 },
      { kind: 'row', index: 5 },
      { kind: 'gap', height: 40 },
    ]);
    expect(segments(even(3), { start: 0, end: 3 }, [])).toEqual([
      { kind: 'row', index: 0 },
      { kind: 'row', index: 1 },
      { kind: 'row', index: 2 },
    ]);
  });

  it('keeps rows outside the span in their place between gaps', () => {
    expect(
      segments([5, 10, 20, 40, 80], { start: 3, end: 4 }, [0, 3, 9]),
    ).toEqual([
      { kind: 'row', index: 0 },
      { kind: 'gap', height: 30 },
      { kind: 'row', index: 3 },
      { kind: 'gap', height: 80 },
    ]);
  });
});
