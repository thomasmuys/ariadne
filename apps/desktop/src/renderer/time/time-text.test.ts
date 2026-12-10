import { describe, expect, it } from 'vitest';
import {
  clockText,
  editedTimes,
  durationText,
  inputsFromEntry,
  newEntryInputs,
  timesFromInputs,
} from './time-text.ts';

const local = (...parts: [number, number, number, number, number]) =>
  new Date(...parts).toISOString();

describe('time text', () => {
  it('writes durations in hours and minutes, and the timer as a clock', () => {
    expect(durationText(0)).toBe('0m');
    expect(durationText(59_999)).toBe('0m');
    expect(durationText(25 * 60_000)).toBe('25m');
    expect(durationText((2 * 60 + 5) * 60_000)).toBe('2h 05m');
    expect(durationText(-5)).toBe('0m');
    expect(clockText(0)).toBe('0:00:00');
    expect(clockText((12 * 60 + 34) * 1000)).toBe('0:12:34');
    expect(clockText(((26 * 60 + 1) * 60 + 2) * 1000)).toBe('26:01:02');
  });

  it('reads the form in local time, with an end past midnight on the next day', () => {
    expect(
      timesFromInputs({ day: '2026-12-10', from: '09:00', to: '09:25' }),
    ).toEqual({
      startedAt: local(2026, 11, 10, 9, 0),
      endedAt: local(2026, 11, 10, 9, 25),
    });
    expect(
      timesFromInputs({ day: '2026-12-31', from: '23:30', to: '00:15' }),
    ).toEqual({
      startedAt: local(2026, 11, 31, 23, 30),
      endedAt: local(2027, 0, 1, 0, 15),
    });
    // No end: a running entry keeps running.
    expect(
      timesFromInputs({ day: '2026-12-10', from: '09:00', to: '' }),
    ).toEqual({ startedAt: local(2026, 11, 10, 9, 0), endedAt: null });
    expect(timesFromInputs({ day: '', from: '09:00', to: '10:00' })).toBe(
      undefined,
    );
    expect(timesFromInputs({ day: '2026-12-10', from: '', to: '' })).toBe(
      undefined,
    );
  });

  it('fills the form from an entry, and a new one with the hour before now', () => {
    expect(
      inputsFromEntry({
        id: '00000000-0000-4000-8000-000000000001',
        taskId: '00000000-0000-4000-8000-000000000002',
        startedAt: local(2026, 11, 10, 8, 5),
        endedAt: null,
      }),
    ).toEqual({ day: '2026-12-10', from: '08:05', to: '' });
    expect(newEntryInputs(new Date(2026, 11, 10, 0, 30))).toEqual({
      day: '2026-12-09',
      from: '23:30',
      to: '00:30',
    });
  });

  it('keeps the stored side of an entry longer than a day when only the other changes', () => {
    const weekend = {
      id: '00000000-0000-4000-8000-000000000001',
      taskId: '00000000-0000-4000-8000-000000000002',
      startedAt: local(2026, 11, 5, 9, 0),
      endedAt: local(2026, 11, 7, 17, 0),
    };
    expect(
      editedTimes(weekend, { day: '2026-12-05', from: '10:00', to: '17:00' }),
    ).toEqual({
      startedAt: local(2026, 11, 5, 10, 0),
      endedAt: weekend.endedAt,
    });
    expect(
      editedTimes(weekend, { day: '2026-12-05', from: '09:00', to: '12:00' }),
    ).toEqual({
      startedAt: weekend.startedAt,
      endedAt: local(2026, 11, 5, 12, 0),
    });
    // A new day moves both.
    expect(
      editedTimes(weekend, { day: '2026-12-06', from: '09:00', to: '17:00' }),
    ).toEqual({
      startedAt: local(2026, 11, 6, 9, 0),
      endedAt: local(2026, 11, 6, 17, 0),
    });
  });
});
