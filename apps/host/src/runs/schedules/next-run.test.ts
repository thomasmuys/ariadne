import { describe, expect, it } from 'vitest';
import { nextRunAt } from './next-run.ts';

// Times are in the test machine's own zone, as the host reads them.
// 2026-12-10 is a Thursday.
const at = (day: number, hours: number, minutes = 0) =>
  new Date(2026, 11, day, hours, minutes);

describe('nextRunAt', () => {
  it('takes today when the time is still ahead, else tomorrow', () => {
    const when = { repeat: 'daily', weekday: null, time: '08:30' } as const;
    expect(nextRunAt(when, at(10, 7))).toEqual(at(10, 8, 30));
    expect(nextRunAt(when, at(10, 9))).toEqual(at(11, 8, 30));
  });

  it('never gives the same instant back', () => {
    const when = { repeat: 'daily', weekday: null, time: '08:30' } as const;
    expect(nextRunAt(when, at(10, 8, 30))).toEqual(at(11, 8, 30));
  });

  it('skips Saturday and Sunday on weekdays', () => {
    const when = { repeat: 'weekdays', weekday: null, time: '08:00' } as const;
    // Friday after eight: the next is Monday the 14th.
    expect(nextRunAt(when, at(11, 9))).toEqual(at(14, 8));
    expect(nextRunAt(when, at(12, 9))).toEqual(at(14, 8));
  });

  it('runs weekly on its day, a week on once it has passed', () => {
    const tuesday = { repeat: 'weekly', weekday: 2, time: '17:00' } as const;
    expect(nextRunAt(tuesday, at(10, 9))).toEqual(at(15, 17));
    const thursday = { repeat: 'weekly', weekday: 4, time: '08:00' } as const;
    expect(nextRunAt(thursday, at(10, 9))).toEqual(at(17, 8));
  });

  it('crosses a month and a year end', () => {
    const when = { repeat: 'daily', weekday: null, time: '00:00' } as const;
    expect(nextRunAt(when, at(31, 12))).toEqual(new Date(2027, 0, 1, 0, 0));
  });
});
