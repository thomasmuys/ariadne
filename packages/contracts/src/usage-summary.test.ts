import { afterEach, describe, expect, it, vi } from 'vitest';
import { usageBuckets } from './usage-summary.ts';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('usageBuckets', () => {
  it('splits the last days at local midnight, today last', () => {
    vi.stubEnv('TZ', 'Europe/Brussels');
    const days = usageBuckets('7d', new Date('2026-12-11T10:20:00Z'));
    expect(days).toHaveLength(7);
    expect(days[0]).toEqual({
      start: '2026-12-04T23:00:00.000Z',
      end: '2026-12-05T23:00:00.000Z',
    });
    expect(days.at(-1)).toEqual({
      start: '2026-12-10T23:00:00.000Z',
      end: '2026-12-11T23:00:00.000Z',
    });
  });

  it('keeps each day whole across a change of clocks', () => {
    vi.stubEnv('TZ', 'Europe/Brussels');
    const days = usageBuckets('30d', new Date('2026-11-10T12:00:00Z'));
    // Clocks went back on 25 October: that day lasted 25 hours.
    expect(days.find((day) => day.start.startsWith('2026-10-24'))).toEqual({
      start: '2026-10-24T22:00:00.000Z',
      end: '2026-10-25T23:00:00.000Z',
    });
  });

  it('takes the last 24 hours by the hour, this one last, the first from a day ago', () => {
    vi.stubEnv('TZ', 'Asia/Kathmandu');
    const hours = usageBuckets('24h', new Date('2026-12-11T10:20:00Z'));
    expect(hours).toHaveLength(25);
    // Kathmandu is 5:45 ahead, so its hours start at a quarter past.
    expect(hours.at(-1)).toEqual({
      start: '2026-12-11T10:15:00.000Z',
      end: '2026-12-11T11:15:00.000Z',
    });
    // The first reaches back a whole day, to the quarter hour.
    expect(hours[0]).toEqual({
      start: '2026-12-10T10:15:00.000Z',
      end: '2026-12-10T11:15:00.000Z',
    });
    expect(hours[1]?.start).toBe('2026-12-10T11:15:00.000Z');
  });

  it('covers 90 days at most', () => {
    expect(usageBuckets('90d', new Date('2026-12-11T10:20:00Z'))).toHaveLength(
      90,
    );
  });
});
