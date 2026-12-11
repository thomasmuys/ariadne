// @vitest-environment happy-dom
import type { Calendar, CalendarEvent } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createCommandRegistry } from '../commands/registry.ts';
import { addJoinCommand, callToJoin } from './join-next.ts';

const work: Calendar = {
  id: '00000000-0000-4000-b000-000000000001',
  name: 'Work',
  site: '',
  hasLink: true,
  color: 'blue',
  shown: true,
  syncedAt: null,
  problem: null,
};
const hidden: Calendar = {
  ...work,
  id: '00000000-0000-4000-b000-000000000002',
  shown: false,
};

const NOW = new Date(2026, 11, 10, 10, 30);
const at = (hour: number, minute = 0) =>
  new Date(2026, 11, 10, hour, minute).toISOString();
const event = (
  title: string,
  start: string,
  end: string,
  callUrl: string | null = `https://zoom.us/j/${title}`,
  calendarId = work.id,
): CalendarEvent => ({
  id: title,
  calendarId,
  title,
  location: '',
  attendees: [],
  allDay: false,
  start,
  end,
  callUrl,
  notePageId: null,
});

describe('callToJoin', () => {
  it('takes the call under way that started last', () => {
    const events = [
      event('Long', at(9), at(12)),
      event('Short', at(10), at(11)),
      event('Next', at(11), at(12)),
    ];
    expect(callToJoin(events, [work], NOW)?.title).toBe('Short');
  });

  it('takes the next call today when none is under way', () => {
    const events = [
      event('Past', at(9), at(10)),
      event('Room only', at(10, 45), at(11), null),
      event('Elsewhere', at(11), at(12), 'https://zoom.us/j/1', hidden.id),
      event('Next', at(14), at(15)),
      event(
        'Tomorrow',
        new Date(2026, 11, 11, 9).toISOString(),
        new Date(2026, 11, 11, 10).toISOString(),
      ),
    ];
    expect(callToJoin(events, [work, hidden], NOW)?.title).toBe('Next');
    expect(callToJoin(events.slice(0, 3), [work, hidden], NOW)).toBeUndefined();
  });
});

describe('the Join command', () => {
  it('opens the call, or says there is none', async () => {
    let events = [event('Sync', at(10), at(11))];
    const commands = createCommandRegistry(() => {});
    const api = {
      call: vi.fn((method: string) =>
        Promise.resolve(method === 'calendars.list' ? [work] : events),
      ),
      openExternal: vi.fn(() => Promise.resolve()),
    };
    const notices: string[] = [];
    addJoinCommand({
      api: api as never,
      commands,
      connected: () => true,
      showNotice: (text) => notices.push(text),
      onError: (error) => {
        throw error;
      },
      now: () => NOW,
    });
    commands.run('calendar.join');
    await vi.waitFor(() => expect(notices).toHaveLength(1));
    expect(api.openExternal).toHaveBeenCalledWith('https://zoom.us/j/Sync');
    expect(notices[0]).toBe('Opening the Zoom call for Sync.');
    events = [];
    commands.run('calendar.join');
    await vi.waitFor(() => expect(notices).toHaveLength(2));
    expect(notices[1]).toBe(
      'No meeting with a call link is under way or later today.',
    );
  });
});
