import { describe, expect, it } from 'vitest';
import {
  canDateBy,
  canReschedule,
  daysBetween,
  defaultDateBy,
  movedDate,
  resizedDate,
  spanOf,
} from './spans.ts';
import { BOOKS, P } from './test-fixtures/table.ts';

/* Rows placed by a date (#910), worked out by hand from test-fixtures/table.ts. */

describe('spanOf', () => {
  it('reads a range from its first to its last day', () => {
    expect(spanOf(BOOKS.dune, P.read)).toEqual({
      start: '2026-12-01',
      end: '2026-12-05',
    });
  });

  it('reads a single date with a time as that one day', () => {
    expect(spanOf(BOOKS.essays, P.read)).toEqual({
      start: '2026-12-10',
      end: '2026-12-10',
    });
  });

  it('reads a created time as its local day', () => {
    expect(spanOf(BOOKS.odes, P.created)).toEqual({
      start: '2026-12-03',
      end: '2026-12-03',
    });
  });

  it('has nothing for a row without a date', () => {
    expect(spanOf(BOOKS.odes, P.read)).toBeUndefined();
  });

  it('turns a range typed backwards round', () => {
    const row = {
      ...BOOKS.dune,
      values: { [P.read.id]: { start: '2026-12-09', end: '2026-12-02' } },
    };
    expect(spanOf(row, P.read)).toEqual({
      start: '2026-12-02',
      end: '2026-12-09',
    });
  });
});

describe('which properties place rows', () => {
  it('takes dates and times, and moves only dates', () => {
    expect(canDateBy('date')).toBe(true);
    expect(canDateBy('createdTime')).toBe(true);
    expect(canDateBy('editedTime')).toBe(true);
    expect(canDateBy('select')).toBe(false);
    expect(canReschedule('date')).toBe(true);
    expect(canReschedule('createdTime')).toBe(false);
  });

  it('starts with the first date, else the first time', () => {
    expect(defaultDateBy([P.notes, P.created, P.read])).toBe(P.read.id);
    expect(defaultDateBy([P.notes, P.edited, P.created])).toBe(P.edited.id);
    expect(defaultDateBy([P.notes])).toBeNull();
  });
});

describe('daysBetween', () => {
  it('counts whole days across a month and a clock change', () => {
    expect(daysBetween('2026-10-24', '2026-10-26')).toBe(2);
    expect(daysBetween('2026-12-30', '2027-01-02')).toBe(3);
    expect(daysBetween('2026-12-05', '2026-12-01')).toBe(-4);
  });
});

describe('movedDate', () => {
  it('moves a range whole, keeping its length', () => {
    expect(
      movedDate({ start: '2026-12-01', end: '2026-12-05' }, '2026-12-29'),
    ).toEqual({ start: '2026-12-29', end: '2027-01-02' });
  });

  it('keeps the times of day', () => {
    expect(
      movedDate(
        { start: '2026-12-01T09:30', end: '2026-12-02T17:00' },
        '2026-12-14',
      ),
    ).toEqual({ start: '2026-12-14T09:30', end: '2026-12-15T17:00' });
  });

  it('gives a row with no date the day it lands on', () => {
    expect(movedDate(undefined, '2026-12-14')).toEqual({ start: '2026-12-14' });
  });
});

describe('resizedDate', () => {
  const range = { start: '2026-12-07', end: '2026-12-10' };

  it('moves either end', () => {
    expect(resizedDate(range, 'end', '2026-12-12')).toEqual({
      start: '2026-12-07',
      end: '2026-12-12',
    });
    expect(resizedDate(range, 'start', '2026-12-05')).toEqual({
      start: '2026-12-05',
      end: '2026-12-10',
    });
  });

  it('stops an end at the other, as a single day', () => {
    expect(resizedDate(range, 'end', '2026-12-01')).toEqual({
      start: '2026-12-07',
    });
    expect(resizedDate(range, 'start', '2026-12-30')).toEqual({
      start: '2026-12-10',
    });
  });

  it('turns a single day into a range', () => {
    expect(resizedDate({ start: '2026-12-07' }, 'end', '2026-12-09')).toEqual({
      start: '2026-12-07',
      end: '2026-12-09',
    });
  });

  it('keeps the time on the end it moves', () => {
    expect(
      resizedDate(
        { start: '2026-12-07T09:00', end: '2026-12-08T17:00' },
        'end',
        '2026-12-11',
      ),
    ).toEqual({ start: '2026-12-07T09:00', end: '2026-12-11T17:00' });
  });
});
