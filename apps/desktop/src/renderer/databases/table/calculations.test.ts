// @vitest-environment happy-dom
import type { DatabaseRow } from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import {
  chosenFor,
  forgetCalculations,
  readCalculations,
} from './calculations.ts';
import { footerText } from './table-footer.ts';

const KEY = 'ariadne.databaseCalculations';
const field = {
  id: 'p1',
  name: 'Minutes',
  type: 'number' as const,
  options: {},
};

afterEach(() => localStorage.clear());

const row = (minutes?: number): DatabaseRow => ({
  id: crypto.randomUUID(),
  title: 'Soup',
  values: minutes === undefined ? {} : { p1: minutes },
  createdAt: '2026-12-11T00:00:00.000Z',
  updatedAt: '2026-12-11T00:00:00.000Z',
  createdBy: 'user',
  editedBy: 'user',
});

describe('column calculations', () => {
  it('reads each database’s old choices, dropping only what this build doesn’t know', () => {
    localStorage.setItem(
      KEY,
      JSON.stringify({
        db1: { p1: 'sum', title: 'from a newer build' },
        db2: { p1: 'count' },
      }),
    );
    expect([...readCalculations(localStorage, 'db1')]).toEqual([['p1', 'sum']]);
    expect(readCalculations(localStorage, 'db3').size).toBe(0);
    forgetCalculations(localStorage, 'db1');
    expect(readCalculations(localStorage, 'db1').size).toBe(0);
    expect(readCalculations(localStorage, 'db2').size).toBe(1);
    localStorage.setItem(KEY, '{not json');
    expect(readCalculations(localStorage, 'db2').size).toBe(0);
  });

  it('shows a calculation only where the column’s type has it', () => {
    const choices = new Map([['p1', 'checked' as const]]);
    expect(chosenFor(choices, field)).toBeUndefined();
    expect(chosenFor(new Map([['p1', 'median' as const]]), field)).toBe(
      'median',
    );
  });

  it('reads as the calculation’s name and its answer', () => {
    const rows = [row(10), row(25), row()];
    expect(footerText(field, rows, undefined)).toBe('Calculate');
    expect(footerText(field, rows, 'sum')).toBe('Sum 35');
    expect(footerText(field, rows, 'percent_empty')).toBe(
      'Percent empty 33.3%',
    );
    expect(footerText(field, [row()], 'average')).toBe('Average –');
  });
});
