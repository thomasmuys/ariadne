import { describe, expect, it } from 'vitest';
import {
  localDay,
  matchesDue,
  matchesPriority,
  Task,
  TaskDueDate,
  TaskLabelName,
  weekOf,
} from './tasks.ts';

describe('task fields', () => {
  it('finds the Monday to Sunday week of a day, across months and DST', () => {
    // Wednesday 9 December 2026.
    expect(weekOf('2026-12-09')).toEqual({
      start: '2026-12-07',
      end: '2026-12-13',
    });
    expect(weekOf('2026-12-07').start).toBe('2026-12-07');
    expect(weekOf('2026-12-13').end).toBe('2026-12-13');
    // Sunday 29 March 2026 (clocks change in Europe).
    expect(weekOf('2026-03-29')).toEqual({
      start: '2026-03-23',
      end: '2026-03-29',
    });
    expect(weekOf('2027-01-01')).toEqual({
      start: '2026-12-28',
      end: '2027-01-03',
    });
  });

  it('writes the local day', () => {
    expect(localDay(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
  });

  it('matches priority at or above the filter', () => {
    expect(matchesPriority('urgent', 'high')).toBe(true);
    expect(matchesPriority('high', 'high')).toBe(true);
    expect(matchesPriority('medium', 'high')).toBe(false);
    expect(matchesPriority('none', 'low')).toBe(false);
    expect(matchesPriority('none', 'none')).toBe(true);
    expect(matchesPriority('low', 'none')).toBe(false);
    expect(matchesPriority('low', 'any')).toBe(true);
  });

  it('matches due dates against today', () => {
    const today = '2026-12-09';
    const due = (dueDate: string | null, status: Task['status'] = 'todo') => ({
      dueDate,
      status,
    });
    expect(matchesDue(due('2026-12-08'), 'overdue', today)).toBe(true);
    expect(matchesDue(due('2026-12-08', 'done'), 'overdue', today)).toBe(false);
    expect(matchesDue(due('2026-12-09'), 'overdue', today)).toBe(false);
    expect(matchesDue(due('2026-12-09'), 'today', today)).toBe(true);
    expect(matchesDue(due('2026-12-07'), 'week', today)).toBe(true);
    expect(matchesDue(due('2026-12-13'), 'week', today)).toBe(true);
    expect(matchesDue(due('2026-12-14'), 'week', today)).toBe(false);
    expect(matchesDue(due('2026-12-14'), 'later', today)).toBe(true);
    expect(matchesDue(due(null), 'week', today)).toBe(false);
    expect(matchesDue(due(null), 'none', today)).toBe(true);
    expect(matchesDue(due(null), 'any', today)).toBe(true);
  });

  it('validates dates and label names', () => {
    expect(TaskDueDate.safeParse('2026-12-31').success).toBe(true);
    expect(TaskDueDate.safeParse('2026-13-01').success).toBe(false);
    expect(TaskDueDate.safeParse('2026-12-31T00:00:00Z').success).toBe(false);
    expect(TaskLabelName.parse('  needs\n review ')).toBe('needs review');
    expect(TaskLabelName.safeParse('   ').success).toBe(false);
    expect(TaskLabelName.safeParse('x'.repeat(41)).success).toBe(false);
  });
});
