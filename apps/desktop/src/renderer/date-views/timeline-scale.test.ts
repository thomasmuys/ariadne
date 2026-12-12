import { describe, expect, it } from 'vitest';
import { barPlace, dayAt, scaleMarks, windowStart } from './timeline-scale.ts';

/* The timeline's axis (#910), with days worked out on a 2026 calendar. */

describe('windowStart', () => {
  it('starts on a Monday, a quarter of the days before the day shown', () => {
    // 42 days at day zoom: 10 days before Sat 12 Dec is Wed 2 Dec; its Monday is 30 Nov.
    expect(windowStart('2026-12-12', 'day')).toBe('2026-11-30');
    // 140 days at week zoom: 35 days before is Sat 7 Nov; its Monday is 2 Nov.
    expect(windowStart('2026-12-12', 'week')).toBe('2026-11-02');
  });
});

describe('barPlace', () => {
  const start = '2026-11-30';

  it('puts a bar from its first day to its last', () => {
    expect(
      barPlace({ start: '2026-12-02', end: '2026-12-04' }, start, 'day'),
    ).toEqual({ from: 2, length: 3, cutStart: false, cutEnd: false });
  });

  it('cuts a bar at the days shown, and says where one lies outside', () => {
    expect(
      barPlace({ start: '2026-11-20', end: '2026-12-01' }, start, 'day'),
    ).toEqual({ from: 0, length: 2, cutStart: true, cutEnd: false });
    // 42 days from 30 Nov end on 10 Jan.
    expect(
      barPlace({ start: '2027-01-09', end: '2027-02-01' }, start, 'day'),
    ).toEqual({ from: 40, length: 2, cutStart: false, cutEnd: true });
    expect(
      barPlace({ start: '2026-11-01', end: '2026-11-29' }, start, 'day'),
    ).toBe('before');
    expect(
      barPlace({ start: '2027-01-11', end: '2027-01-11' }, start, 'day'),
    ).toBe('after');
  });
});

describe('dayAt', () => {
  it('finds the day under a point, 40 pixels a day zoomed to days', () => {
    expect(dayAt('2026-11-30', 0, 'day')).toBe('2026-11-30');
    expect(dayAt('2026-11-30', 39, 'day')).toBe('2026-11-30');
    expect(dayAt('2026-11-30', 81, 'day')).toBe('2026-12-02');
  });
});

describe('scaleMarks', () => {
  it('writes the months over the days, and each day zoomed to days', () => {
    const { months, ticks } = scaleMarks('2026-11-30', 'day');
    expect(months.map((m) => [m.offset, m.length])).toEqual([
      [0, 1],
      [1, 31],
      [32, 10],
    ]);
    expect(ticks).toHaveLength(42);
    expect(ticks[2]).toMatchObject({ label: '2', offset: 2, length: 1 });
  });

  it('marks each week zoomed to weeks, and only months zoomed out', () => {
    const { ticks } = scaleMarks('2026-11-02', 'week');
    expect(ticks).toHaveLength(20);
    expect(ticks[1]).toMatchObject({ label: '9', offset: 7, length: 7 });
    expect(scaleMarks('2026-11-02', 'month').ticks).toEqual([]);
  });
});
