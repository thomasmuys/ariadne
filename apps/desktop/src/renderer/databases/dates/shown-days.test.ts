import { describe, expect, it } from 'vitest';
import { itemKey, showsDay, shownSpan, turned } from './shown-days.ts';

/* The days a database's calendar or timeline shows (#910). */

const settings = { calendarRange: 'month', timelineZoom: 'day' } as const;
const month = { layout: 'calendar', anchor: '2026-12-12', settings } as const;
const line = { layout: 'timeline', anchor: '2026-12-12', settings } as const;

describe('shown days', () => {
  it('shows every week touching the month, Monday first', () => {
    expect(shownSpan(month)).toEqual({
      first: '2026-11-30',
      last: '2027-01-03',
    });
    expect(showsDay(month, '2027-01-03')).toBe(true);
    expect(showsDay(month, '2027-01-04')).toBe(false);
  });

  it('shows the timeline’s 42 days zoomed to days', () => {
    expect(shownSpan(line)).toEqual({
      first: '2026-11-30',
      last: '2027-01-10',
    });
  });

  it('turns a month, or two weeks of the timeline zoomed to days', () => {
    expect(turned(month, 1, '2026-12-12')).toBe('2027-01-01');
    expect(turned(line, -1, '2026-12-12')).toBe('2026-11-28');
    expect(turned(line, 0, '2026-12-25')).toBe('2026-12-25');
  });

  it('reaches an item on its first day shown, its row or the No date list', () => {
    const id = 'r';
    expect(itemKey(month, { id, start: '2026-11-20', end: '2026-12-02' })).toBe(
      'cal|2026-11-30|r',
    );
    expect(itemKey(month, { id, start: '2026-12-05', end: '2026-12-05' })).toBe(
      'cal|2026-12-05|r',
    );
    expect(itemKey(line, { id, start: '2026-12-05', end: '2026-12-05' })).toBe(
      'tl|r',
    );
    expect(itemKey(month, { id, start: null, end: null })).toBe('nd|r');
  });
});
