import { describe, expect, it } from 'vitest';
import {
  currentSprint,
  openSprints,
  sprintDatesProblem,
  SprintName,
  type Sprint,
} from './sprints.ts';

const sprint = (
  name: string,
  startDate: string,
  endDate: string,
  closedAt: string | null = null,
): Sprint => ({
  id: `00000000-0000-4000-8000-00000000000${name.length}`,
  name,
  startDate,
  endDate,
  closedAt,
});

describe('sprintDatesProblem', () => {
  it('takes a one-day sprint and a two-week one', () => {
    expect(
      sprintDatesProblem({ startDate: '2026-12-14', endDate: '2026-12-14' }),
    ).toBeUndefined();
    expect(
      sprintDatesProblem({ startDate: '2026-12-14', endDate: '2026-12-27' }),
    ).toBeUndefined();
  });

  it('refuses an end before the start, and more than a year', () => {
    expect(
      sprintDatesProblem({ startDate: '2026-12-14', endDate: '2026-12-13' }),
    ).toBe('A sprint must end on or after the day it starts.');
    expect(
      sprintDatesProblem({ startDate: '2026-01-01', endDate: '2027-01-02' }),
    ).toBe('A sprint can run for a year at most.');
  });
});

describe('currentSprint', () => {
  const closed = sprint(
    'Old',
    '2026-11-30',
    '2026-12-13',
    '2026-12-13T17:00:00.000Z',
  );
  const now = sprint('Now', '2026-12-14', '2026-12-27');
  const next = sprint('Next one', '2026-12-28', '2027-01-10');

  it('is the open sprint that starts first, ended or not', () => {
    expect(currentSprint([next, now, closed])).toBe(now);
  });

  it('moves to the next sprint once the current one is closed', () => {
    expect(currentSprint([next, closed])).toBe(next);
  });

  it('is none once every sprint is closed', () => {
    expect(currentSprint([closed])).toBeUndefined();
    expect(currentSprint([])).toBeUndefined();
  });
});

describe('openSprints', () => {
  it('leaves closed sprints out and orders the rest by first day', () => {
    const a = sprint('A', '2027-01-04', '2027-01-17');
    const b = sprint('B', '2026-12-14', '2026-12-27');
    const c = sprint(
      'C',
      '2026-11-30',
      '2026-12-13',
      '2026-12-13T17:00:00.000Z',
    );
    expect(openSprints([a, b, c])).toEqual([b, a]);
  });
});

describe('SprintName', () => {
  it('keeps one line without surrounding spaces', () => {
    expect(SprintName.parse('  Sprint\n 4 ')).toBe('Sprint 4');
    expect(SprintName.safeParse('   ').success).toBe(false);
  });
});
