import { describe, expect, it } from 'vitest';
import { upcoming, upcomingDays } from './task-upcoming.ts';

type Dated = { id: string; dueDate: string | null; status: 'todo' | 'done' };

const task = (
  id: string,
  dueDate: string | null,
  status: Dated['status'] = 'todo',
): Dated => ({ id, dueDate, status });

const ids = (tasks: readonly Dated[]) => tasks.map((t) => t.id);

// 2026-12-11 is a Friday.
const TODAY = '2026-12-11';

describe('upcoming', () => {
  it('lists the seven days from today', () => {
    expect(upcomingDays(TODAY)).toEqual([
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
      '2026-12-14',
      '2026-12-15',
      '2026-12-16',
      '2026-12-17',
    ]);
  });

  it('puts each task on its day, open ones before done ones', () => {
    const shown = upcoming(
      [
        task('a', '2026-12-12', 'done'),
        task('b', '2026-12-12'),
        task('c', '2026-12-17'),
        task('none', null),
      ],
      TODAY,
    );
    expect(shown.days.map((day) => [day.day, ids(day.tasks)])).toEqual([
      ['2026-12-11', []],
      ['2026-12-12', ['b', 'a']],
      ['2026-12-13', []],
      ['2026-12-14', []],
      ['2026-12-15', []],
      ['2026-12-16', []],
      ['2026-12-17', ['c']],
    ]);
    expect(shown.overdue).toEqual([]);
    expect(shown.later).toEqual([]);
  });

  it('groups later tasks by the Monday of their week', () => {
    const shown = upcoming(
      [
        task('fri', '2026-12-18'),
        task('sun', '2026-12-20'),
        task('jan', '2027-01-06'),
        task('mon', '2026-12-21'),
      ],
      TODAY,
    );
    expect(shown.later.map((week) => [week.day, ids(week.tasks)])).toEqual([
      ['2026-12-14', ['fri', 'sun']],
      ['2026-12-21', ['mon']],
      ['2027-01-04', ['jan']],
    ]);
  });

  it('lists open tasks due before today as overdue', () => {
    const shown = upcoming(
      [
        task('late', '2026-12-01'),
        task('finished', '2026-12-10', 'done'),
        task('ticked', '2026-12-09', 'done'),
      ],
      TODAY,
      { keep: new Set(['ticked']) },
    );
    expect(ids(shown.overdue)).toEqual(['late', 'ticked']);
  });
});
