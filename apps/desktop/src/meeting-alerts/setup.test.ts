import type { CalendarEvent, HostEvent } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import type { HostConnectionState } from '../host-client.ts';
import { setUpMeetingAlerts } from './setup.ts';

const meeting = (id: string, callUrl: string | null): CalendarEvent => ({
  id,
  calendarId: '7d1f5c1e-9a42-4c55-9d38-3c7d0b6c2f11',
  title: `Meeting ${id}`,
  location: '',
  attendees: [],
  allDay: false,
  start: '2026-12-11T14:00:00.000Z',
  end: '2026-12-11T15:00:00.000Z',
  callUrl,
  notePageId: null,
});

/** A host client whose answers the test hands out one by one. */
function fakeClient() {
  const answers: ((events: CalendarEvent[]) => void)[] = [];
  let onState: (state: HostConnectionState) => void = () => undefined;
  let onEvent: (event: HostEvent) => void = () => undefined;
  const client = {
    call: vi.fn(
      () => new Promise<CalendarEvent[]>((resolve) => answers.push(resolve)),
    ),
    onState: (listener: typeof onState) => {
      onState = listener;
      return () => undefined;
    },
    onEvent: (listener: typeof onEvent) => {
      onEvent = listener;
      return () => undefined;
    },
  };
  return {
    client,
    answers,
    connect: () => onState({ status: 'connected' } as HostConnectionState),
    due: () =>
      onEvent({ type: 'event', event: 'calendars.alertsDue', data: {} }),
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('setUpMeetingAlerts', () => {
  it('takes due meetings on connect and when due, with Join for a call', async () => {
    const host = fakeClient();
    const notify = vi.fn();
    const openCall = vi.fn();
    setUpMeetingAlerts({
      client: host.client as never,
      notifier: { notify },
      openCall,
      now: () => new Date('2026-12-11T13:55:00.000Z'),
    });
    host.connect();
    host.due();
    expect(host.client.call).toHaveBeenCalledWith(
      'calendars.takeAlerts',
      undefined,
    );
    host.answers[0]!([
      meeting('a', 'https://meet.google.com/abc-defg-hij'),
      meeting('b', null),
    ]);
    await settle();
    expect(notify).toHaveBeenCalledTimes(2);
    const [key, text, target, action] = notify.mock.calls[0]!;
    expect(key).toBe('meeting:7d1f5c1e-9a42-4c55-9d38-3c7d0b6c2f11/a');
    expect(text.title).toBe('Meeting a');
    expect(text.body).toMatch(/^Starts in 5 minutes · .* · Meet call$/);
    expect(target).toEqual({
      channel: 'ariadne:open-event',
      id: JSON.stringify({
        calendarId: '7d1f5c1e-9a42-4c55-9d38-3c7d0b6c2f11',
        id: 'a',
        start: '2026-12-11T14:00:00.000Z',
      }),
    });
    expect(action.text).toBe('Join');
    action.run();
    expect(openCall).toHaveBeenCalledWith(
      'https://meet.google.com/abc-defg-hij',
    );
    // No call link, no Join.
    expect(notify.mock.calls[1]![3]).toBeUndefined();
    // The due event asked meanwhile runs once after the first take.
    expect(host.client.call).toHaveBeenCalledTimes(2);
  });
});
