import { describe, expect, it } from 'vitest';
import { describeNext, describeWhen } from './schedule-text.ts';

describe('describeWhen', () => {
  it('names the repeat and the time', () => {
    expect(
      describeWhen({ repeat: 'daily', weekday: null, time: '08:00' }),
    ).toBe('Every day at 08:00');
    expect(
      describeWhen({ repeat: 'weekdays', weekday: null, time: '07:30' }),
    ).toBe('Weekdays at 07:30');
    expect(describeWhen({ repeat: 'weekly', weekday: 2, time: '17:00' })).toBe(
      'Every Tuesday at 17:00',
    );
  });
});

describe('describeNext', () => {
  // Thursday 10 December 2026, 08:00, local time.
  const now = new Date(2026, 11, 10, 8, 0);
  const next = (day: number, hours: number) =>
    new Date(2026, 11, day, hours, 30).toISOString();

  it('says paused for a paused schedule', () => {
    expect(
      describeNext(
        { archivedProject: null, paused: true, nextRunAt: null },
        now,
      ),
    ).toBe('Paused');
  });

  it('says today and tomorrow in words, other days by date', () => {
    expect(
      describeNext(
        { archivedProject: null, paused: false, nextRunAt: next(10, 9) },
        now,
      ),
    ).toMatch(/^Next today, 09:30$/);
    expect(
      describeNext(
        { archivedProject: null, paused: false, nextRunAt: next(11, 9) },
        now,
      ),
    ).toMatch(/^Next tomorrow, 09:30$/);
    expect(
      describeNext(
        { archivedProject: null, paused: false, nextRunAt: next(15, 9) },
        now,
      ),
    ).toMatch(/^Next .*15.*, 09:30$/);
  });
});
