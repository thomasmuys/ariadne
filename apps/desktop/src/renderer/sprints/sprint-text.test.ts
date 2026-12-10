import type { Sprint } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import {
  nextSprintDraft,
  sprintAfter,
  sprintChoices,
  sprintDays,
  sprintFilterOptions,
  sprintTiming,
} from './sprint-text.ts';

let n = 0;
function sprint(fields: Partial<Sprint> & Pick<Sprint, 'name'>): Sprint {
  n += 1;
  return {
    id: `00000000-0000-4000-a000-${String(n).padStart(12, '0')}`,
    startDate: '2026-12-14',
    endDate: '2026-12-27',
    closedAt: null,
    ...fields,
  };
}

const TODAY = '2026-12-16';

describe('sprint days', () => {
  it('writes a sprint as its first and last day', () => {
    const text = sprintDays(sprint({ name: 'S' }), TODAY);
    expect(text).toMatch(/14/);
    expect(text).toMatch(/27/);
    expect(text).not.toMatch(/2026/);
    expect(
      sprintDays({ startDate: '2026-12-28', endDate: '2027-01-10' }, TODAY),
    ).toMatch(/2027/);
  });

  it('says where an open sprint stands', () => {
    const running = sprint({ name: 'S' });
    expect(sprintTiming(running, '2026-12-13')).toBe('Starts tomorrow');
    expect(sprintTiming(running, '2026-12-10')).toBe('Starts in 4 days');
    expect(sprintTiming(running, TODAY)).toBe('11 days left');
    expect(sprintTiming(running, '2026-12-26')).toBe('1 day left');
    expect(sprintTiming(running, '2026-12-27')).toBe('Last day');
    expect(sprintTiming(running, '2026-12-28')).toBe('Ended yesterday');
    expect(sprintTiming(running, '2026-12-30')).toBe('Ended 3 days ago');
  });
});

describe('nextSprintDraft', () => {
  it('plans two weeks from today first', () => {
    expect(nextSprintDraft([], TODAY)).toEqual({
      name: 'Sprint 1',
      startDate: TODAY,
      endDate: '2026-12-29',
    });
  });

  it('follows the last sprint and runs as long', () => {
    const week = sprint({
      name: 'Sprint 1',
      startDate: '2026-12-14',
      endDate: '2026-12-20',
    });
    expect(nextSprintDraft([week], TODAY)).toEqual({
      name: 'Sprint 2',
      startDate: '2026-12-21',
      endDate: '2026-12-27',
    });
  });

  it('starts today when the last sprint ended long ago, with a free name', () => {
    const old = sprint({
      name: 'Sprint 2',
      startDate: '2026-11-02',
      endDate: '2026-11-15',
      closedAt: '2026-11-15T17:00:00.000Z',
    });
    expect(nextSprintDraft([old], TODAY)).toEqual({
      name: 'Sprint 3',
      startDate: TODAY,
      endDate: '2026-12-29',
    });
  });
});

describe('sprint choices', () => {
  const closed = sprint({
    name: 'Old',
    startDate: '2026-11-30',
    endDate: '2026-12-13',
    closedAt: '2026-12-13T17:00:00.000Z',
  });
  const now = sprint({ name: 'Now' });
  const next = sprint({
    name: 'Next',
    startDate: '2026-12-28',
    endDate: '2027-01-10',
  });
  const all = [closed, next, now];

  it('filters by any, the current sprint, the backlog or another open one', () => {
    expect(sprintFilterOptions(all)).toEqual([
      ['any', 'Any sprint'],
      ['current', 'Current sprint (Now)'],
      ['none', 'Backlog'],
      [next.id, 'Next'],
    ]);
    expect(sprintFilterOptions([closed])[1]).toEqual([
      'current',
      'Current sprint',
    ]);
  });

  it('offers a task the backlog and open sprints, and shows a closed one it is in', () => {
    expect(sprintChoices(all, { sprintId: null })).toEqual([
      { value: '', text: 'Backlog', disabled: false },
      { value: now.id, text: 'Now', disabled: false },
      { value: next.id, text: 'Next', disabled: false },
    ]);
    expect(sprintChoices(all, { sprintId: closed.id }).at(-1)).toEqual({
      value: closed.id,
      text: 'Old (closed)',
      disabled: true,
    });
  });

  it('finds the sprint that runs next', () => {
    expect(sprintAfter(all, now)).toBe(next);
    expect(sprintAfter(all, next)).toBeUndefined();
  });
});
