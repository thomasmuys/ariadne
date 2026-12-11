// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { daysOf, type BuildEntry } from './changelog.ts';
import {
  barWidths,
  changeCounts,
  createTimelineRail,
} from './timeline-rail.ts';

const build = (n: number, date: string, upkeep = 0): BuildEntry => ({
  build: n,
  date,
  through: n * 10,
  changes: [
    { pr: n * 10, text: 'A.', kind: 'new' },
    { pr: n * 10, text: 'B.', kind: 'fixed' },
    { pr: n * 10, text: 'C.', kind: 'new' },
  ],
  upkeep,
});
const days = daysOf([
  build(9, '2026-12-11', 1),
  build(8, '2026-12-11'),
  build(7, '2026-12-10'),
]);

function setup() {
  document.body.innerHTML = '';
  const jump = vi.fn();
  const rail = createTimelineRail(days, jump);
  document.body.append(rail.element);
  const rows = [...rail.element.querySelectorAll('button')];
  return { rail, rows, jump };
}

describe('changeCounts', () => {
  it('counts each kind in order and says it in words', () => {
    const { counts, words } = changeCounts(build(1, '2026-12-10', 2));
    expect(counts.map((c) => [c.kind, c.count])).toEqual([
      ['new', 2],
      ['fixed', 1],
    ]);
    expect(words).toBe('2 new, 1 fixed, 2 behind the scenes');
    expect(changeCounts({ changes: [], upkeep: 0 }).words).toBe(
      'no changes listed',
    );
  });
});

describe('barWidths', () => {
  it('keeps small counts and shares big ones out in proportion', () => {
    expect(barWidths([2, 1])).toEqual([2, 1]);
    expect(barWidths([12, 3, 1])).toEqual([6, 2, 1]);
    expect(barWidths([40, 40])).toEqual([4, 4]);
  });
});

describe('the timeline rail', () => {
  it('lists each day then its builds, named with what they changed', () => {
    const { rows } = setup();
    expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual([
      expect.stringMatching(/: 4 new, 2 fixed, 1 behind the scenes$/),
      'Build 9: 2 new, 1 fixed, 1 behind the scenes',
      'Build 8: 2 new, 1 fixed',
      expect.stringMatching(/: 2 new, 1 fixed$/),
      'Build 7: 2 new, 1 fixed',
    ]);
    expect(rows[1]?.querySelectorAll('.timeline-bar')).toHaveLength(2);
  });

  it('is one tab stop that arrows, pages, Home and End move through', () => {
    const { rows } = setup();
    expect(rows.map((r) => r.tabIndex)).toEqual([0, -1, -1, -1, -1]);
    rows[0]?.focus();
    const key = (k: string) =>
      document.activeElement?.dispatchEvent(
        new KeyboardEvent('keydown', { key: k, bubbles: true }),
      );
    key('ArrowDown');
    expect(document.activeElement).toBe(rows[1]);
    key('End');
    expect(document.activeElement).toBe(rows[4]);
    key('ArrowUp');
    expect(document.activeElement).toBe(rows[3]);
    key('Home');
    expect(document.activeElement).toBe(rows[0]);
    key('PageDown');
    expect(document.activeElement).toBe(rows[4]);
    key('PageUp');
    expect(document.activeElement).toBe(rows[0]);
    expect(rows.filter((r) => r.tabIndex === 0)).toEqual([rows[0]]);
  });

  it('jumps on a click or a key, and marks the current row', () => {
    const { rail, rows, jump } = setup();
    rows[2]?.dispatchEvent(new MouseEvent('click', { detail: 1 }));
    expect(jump).toHaveBeenLastCalledWith({ build: 8 }, false);
    rows[3]?.dispatchEvent(new MouseEvent('click', { detail: 0 }));
    expect(jump).toHaveBeenLastCalledWith({ day: '2026-12-10' }, true);

    rail.setCurrent({ build: 7 });
    expect(rows[4]?.getAttribute('aria-current')).toBe('location');
    expect(rows[4]?.tabIndex).toBe(0);
    rail.setCurrent({ day: '2026-12-11' });
    expect(rows[4]?.hasAttribute('aria-current')).toBe(false);
    expect(rows[0]?.getAttribute('aria-current')).toBe('location');
  });
});
