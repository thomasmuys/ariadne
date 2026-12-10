// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import type { Calendar } from '@ariadne/contracts';
import { calendarsSummary } from './calendars-section.ts';

const calendar = (name: string): Calendar => ({
  id: name,
  name,
  site: 'outlook.live.com',
  hasLink: true,
  color: 'blue',
  shown: true,
  syncedAt: null,
  problem: null,
});

describe('calendarsSummary', () => {
  it('names the calendars, or says there are none', () => {
    expect(calendarsSummary([])).toBe('No calendars yet.');
    expect(calendarsSummary([calendar('Work')])).toBe('1 calendar: Work.');
    expect(calendarsSummary([calendar('Work'), calendar('Family')])).toBe(
      '2 calendars: Work, Family.',
    );
  });
});
