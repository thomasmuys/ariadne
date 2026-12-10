import { describe, expect, it } from 'vitest';
import {
  nextDueDate,
  repeatText,
  TaskRepeat,
  withMonthDay,
} from './task-repeat.ts';

// 2026-12-10 is a Thursday.
const THURSDAY = '2026-12-10';

describe('nextDueDate', () => {
  it('moves a weekly task on by a week from its due date', () => {
    const repeat = TaskRepeat.parse({
      rule: 'weekly',
      days: ['thu'],
      from: 'due',
    });
    expect(nextDueDate(repeat, { dueDate: THURSDAY, doneDay: THURSDAY })).toBe(
      '2026-12-17',
    );
  });

  it('lands on the next chosen day of the week', () => {
    const repeat = TaskRepeat.parse({
      rule: 'weekly',
      days: ['thu', 'mon'],
      from: 'due',
    });
    expect(nextDueDate(repeat, { dueDate: THURSDAY, doneDay: THURSDAY })).toBe(
      '2026-12-14',
    );
  });

  it('skips the weekend for weekdays', () => {
    const repeat = TaskRepeat.parse({ rule: 'weekdays', from: 'due' });
    expect(
      nextDueDate(repeat, { dueDate: '2026-12-11', doneDay: '2026-12-11' }),
    ).toBe('2026-12-14');
  });

  it('counts from the day it was done when asked', () => {
    const repeat = TaskRepeat.parse({
      rule: 'everyDays',
      days: 3,
      from: 'done',
    });
    expect(
      nextDueDate(repeat, { dueDate: '2026-12-01', doneDay: THURSDAY }),
    ).toBe('2026-12-13');
  });

  it('counts from the day it was done when there is no due date', () => {
    const repeat = TaskRepeat.parse({ rule: 'daily', from: 'due' });
    expect(nextDueDate(repeat, { dueDate: null, doneDay: THURSDAY })).toBe(
      '2026-12-11',
    );
  });

  it('catches a late task up to the first day after it was done', () => {
    const repeat = TaskRepeat.parse({
      rule: 'weekly',
      days: ['mon'],
      from: 'due',
    });
    // Due three Mondays ago, done on Thursday: next Monday.
    expect(
      nextDueDate(repeat, { dueDate: '2026-11-16', doneDay: THURSDAY }),
    ).toBe('2026-12-14');
  });

  it('keeps an early finish on its schedule', () => {
    const repeat = TaskRepeat.parse({
      rule: 'everyDays',
      days: 14,
      from: 'due',
    });
    expect(
      nextDueDate(repeat, { dueDate: '2026-12-20', doneDay: THURSDAY }),
    ).toBe('2027-01-03');
  });

  it('keeps the day of the month, or the last day of a shorter month', () => {
    const repeat = TaskRepeat.parse({ rule: 'monthly', from: 'due' });
    expect(
      nextDueDate(repeat, { dueDate: '2027-01-31', doneDay: '2027-01-31' }),
    ).toBe('2027-02-28');
    expect(
      nextDueDate(repeat, { dueDate: '2026-12-15', doneDay: '2026-12-15' }),
    ).toBe('2027-01-15');
    expect(
      nextDueDate(repeat, { dueDate: '2028-01-30', doneDay: '2028-01-30' }),
    ).toBe('2028-02-29');
  });

  it('keeps a monthly task on its day after a shorter month', () => {
    const repeat = TaskRepeat.parse({ rule: 'monthly', day: 31, from: 'due' });
    expect(
      nextDueDate(repeat, { dueDate: '2027-02-28', doneDay: '2027-02-28' }),
    ).toBe('2027-03-31');
    // Caught up over a short month in one go.
    expect(
      nextDueDate(repeat, { dueDate: '2027-01-31', doneDay: '2027-03-05' }),
    ).toBe('2027-03-31');
    expect(
      withMonthDay({ rule: 'monthly', from: 'due' }, '2027-01-31'),
    ).toEqual({ rule: 'monthly', day: 31, from: 'due' });
  });

  it('counts from the day it was done when the due date is too old', () => {
    const repeat = TaskRepeat.parse({ rule: 'daily', from: 'due' });
    expect(
      nextDueDate(repeat, { dueDate: '1990-01-01', doneDay: THURSDAY }),
    ).toBe('2026-12-11');
  });

  it('crosses daylight saving changes by whole days', () => {
    const repeat = TaskRepeat.parse({ rule: 'daily', from: 'due' });
    expect(
      nextDueDate(repeat, { dueDate: '2027-03-27', doneDay: '2027-03-27' }),
    ).toBe('2027-03-28');
  });
});

describe('TaskRepeat', () => {
  it('orders weekly days from Monday and drops repeats', () => {
    expect(
      TaskRepeat.parse({
        rule: 'weekly',
        days: ['fri', 'mon', 'fri'],
        from: 'due',
      }),
    ).toEqual({ rule: 'weekly', days: ['mon', 'fri'], from: 'due' });
  });

  it('refuses a weekly repeat without days and a gap out of range', () => {
    expect(
      TaskRepeat.safeParse({ rule: 'weekly', days: [], from: 'due' }).success,
    ).toBe(false);
    expect(
      TaskRepeat.safeParse({ rule: 'everyDays', days: 0, from: 'due' }).success,
    ).toBe(false);
    expect(
      TaskRepeat.safeParse({ rule: 'everyDays', days: 366, from: 'due' })
        .success,
    ).toBe(false);
  });
});

describe('repeatText', () => {
  it('says the repeat in words', () => {
    expect(
      repeatText({ rule: 'weekly', days: ['mon', 'thu'], from: 'due' }),
    ).toBe('weekly on Mon, Thu');
    expect(repeatText({ rule: 'everyDays', days: 3, from: 'done' })).toBe(
      'every 3 days from when done',
    );
    expect(repeatText({ rule: 'weekdays', from: 'due' })).toBe('every weekday');
  });
});
