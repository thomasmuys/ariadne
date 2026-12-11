// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import {
  addDays,
  addMonths,
  byDueDate,
  calendarWeeks,
  inMonth,
  nudgedDate,
  parseCalendarMode,
  shiftAnchor,
} from './task-calendar.ts';
import { task } from './tasks-test-setup.ts';

describe('calendar dates', () => {
  it('moves days across months, years and daylight saving', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
    expect(addDays('2026-03-28', 2)).toBe('2026-03-30');
    expect(addDays('2026-10-24', 7)).toBe('2026-10-31');
  });

  it('moves to the first of another month, from any day', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-01');
    expect(addMonths('2026-12-10', 1)).toBe('2027-01-01');
    expect(addMonths('2026-01-15', -1)).toBe('2025-12-01');
    expect(addMonths('2026-12-10', 0)).toBe('2026-12-01');
  });

  it('shifts a month or a week', () => {
    expect(shiftAnchor('2026-12-10', 'month', 1)).toBe('2027-01-01');
    expect(shiftAnchor('2026-12-10', 'week', -1)).toBe('2026-12-03');
  });

  it('shows the Monday-first weeks that touch the month', () => {
    // December 2026 starts on a Tuesday and ends on a Thursday.
    const weeks = calendarWeeks('2026-12-10', 'month');
    expect(weeks).toHaveLength(5);
    expect(weeks[0]![0]).toBe('2026-11-30');
    expect(weeks.at(-1)!.at(-1)).toBe('2027-01-03');
    expect(weeks.every((week) => week.length === 7)).toBe(true);
    // February 2027 starts on a Monday and ends on a Sunday: four weeks.
    expect(calendarWeeks('2027-02-14', 'month')).toHaveLength(4);
    // August 2027 needs six.
    expect(calendarWeeks('2027-08-01', 'month')).toHaveLength(6);
  });

  it('shows one week from Monday to Sunday', () => {
    expect(calendarWeeks('2026-12-10', 'week')).toEqual([
      [
        '2026-12-07',
        '2026-12-08',
        '2026-12-09',
        '2026-12-10',
        '2026-12-11',
        '2026-12-12',
        '2026-12-13',
      ],
    ]);
  });

  it('tells days of the month from those around it', () => {
    expect(inMonth('2026-11-30', '2026-12-10')).toBe(false);
    expect(inMonth('2026-12-01', '2026-12-10')).toBe(true);
  });

  it('moves a date a day with Left and Right, a week with Up and Down', () => {
    expect(nudgedDate('2026-12-10', 'ArrowRight')).toBe('2026-12-11');
    expect(nudgedDate('2026-12-10', 'ArrowLeft')).toBe('2026-12-09');
    expect(nudgedDate('2026-12-10', 'ArrowDown')).toBe('2026-12-17');
    expect(nudgedDate('2026-12-10', 'ArrowUp')).toBe('2026-12-03');
    expect(nudgedDate('2026-12-10', 'Enter')).toBeUndefined();
  });

  it('reads a stored mode, a month by default', () => {
    expect(parseCalendarMode('week')).toBe('week');
    expect(parseCalendarMode(null)).toBe('month');
    expect(parseCalendarMode('year')).toBe('month');
  });
});

describe('byDueDate', () => {
  it('groups tasks by day in the order given, and lists those with none', () => {
    const a = { ...task('A', 'todo', 0), dueDate: '2026-12-11' };
    const b = { ...task('B', 'todo', 1), dueDate: null };
    const c = { ...task('C', 'doing', 0), dueDate: '2026-12-11' };
    const { days, undated } = byDueDate([a, b, c], (t) => t.dueDate);
    expect(days.get('2026-12-11')).toEqual([a, c]);
    expect(undated).toEqual([b]);
  });

  it('places a task by the date it is given', () => {
    const a = { ...task('A', 'todo', 0), dueDate: '2026-12-11' };
    const { days } = byDueDate([a], () => '2026-12-18');
    expect([...days.keys()]).toEqual(['2026-12-18']);
  });
});
