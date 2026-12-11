// @vitest-environment happy-dom
import { plannedOn, type Task } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { todayChange } from './today-toggle.ts';

const at = (day: string | null) =>
  ({ today: day === null ? null : { day, position: 0 } }) as Task;
const TODAY = '2026-12-11';

describe('todayChange', () => {
  it('adds unless every task is in Today for today already', () => {
    expect(todayChange([at(null)], TODAY)).toEqual({
      field: 'today',
      on: true,
      day: TODAY,
    });
    expect(todayChange([at(TODAY), at(null)], TODAY).on).toBe(true);
    expect(todayChange([at(TODAY), at(TODAY)], TODAY).on).toBe(false);
    // From yesterday is kept for today, not taken out.
    expect(todayChange([at('2026-12-10')], TODAY).on).toBe(true);
  });

  it('counts only today, or a later day, as planned', () => {
    expect(plannedOn(at('2026-12-10'), TODAY)).toBe(false);
    expect(plannedOn(at(TODAY), TODAY)).toBe(true);
    expect(plannedOn(at(null), TODAY)).toBe(false);
  });
});
