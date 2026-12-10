import { describe, expect, it } from 'vitest';
import { timeEntryProblem, trackedMs, type TimeEntry } from './time.ts';

const now = new Date('2026-12-10T10:00:00.000Z');

function entry(startedAt: string, endedAt: string | null): TimeEntry {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    taskId: '00000000-0000-4000-8000-000000000002',
    startedAt,
    endedAt,
  };
}

describe('time entries', () => {
  it('adds up finished entries and a running one up to now', () => {
    expect(
      trackedMs(
        [
          entry('2026-12-10T08:00:00.000Z', '2026-12-10T08:30:00.000Z'),
          entry('2026-12-09T23:50:00.000Z', '2026-12-10T00:10:00.000Z'),
          entry('2026-12-10T09:59:00.000Z', null),
        ],
        now,
      ),
    ).toBe((30 + 20 + 1) * 60_000);
  });

  it('never counts below zero when the clock went back', () => {
    expect(trackedMs([entry('2026-12-10T10:05:00.000Z', null)], now)).toBe(0);
    expect(trackedMs([], now)).toBe(0);
  });

  it('refuses entries that end before they start or start in the future', () => {
    expect(
      timeEntryProblem(
        {
          startedAt: '2026-12-10T09:00:00.000Z',
          endedAt: '2026-12-10T09:00:00.000Z',
        },
        now,
      ),
    ).toBe('An entry must end after it starts.');
    expect(
      timeEntryProblem(
        {
          startedAt: '2026-12-10T11:00:00.000Z',
          endedAt: '2026-12-10T12:00:00.000Z',
        },
        now,
      ),
    ).toBe('An entry cannot start in the future.');
    expect(
      timeEntryProblem(
        {
          startedAt: '2026-12-10T09:00:00.000Z',
          endedAt: '2026-12-10T09:01:00.000Z',
        },
        now,
      ),
    ).toBeUndefined();
    // An end typed before the start reads as the next day: refused here.
    expect(
      timeEntryProblem(
        {
          startedAt: '2026-12-10T09:00:00.000Z',
          endedAt: '2026-12-11T08:00:00.000Z',
        },
        now,
      ),
    ).toBe('An entry cannot end in the future.');
    // A clock a few seconds ahead of the host's is fine.
    expect(
      timeEntryProblem(
        { startedAt: '2026-12-10T10:00:30.000Z', endedAt: null },
        now,
      ),
    ).toBeUndefined();
  });
});
