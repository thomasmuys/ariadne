import type { Calendar, CalendarEvent } from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import type { CommandRegistry } from '../commands/registry.ts';
import { localDay } from '../daily-note.ts';
import type { ShowNotice } from '../notice.ts';
import { callName } from './event-facts.ts';
import { joinCall } from './event-details.ts';

/**
 * The call to join now: of today's events with a call link on shown
 * calendars, the one under way that started last, or else the next to
 * start today.
 */
export function callToJoin(
  events: readonly CalendarEvent[],
  calendars: readonly Calendar[],
  now: Date,
): CalendarEvent | undefined {
  const shown = new Set(calendars.filter((c) => c.shown).map((c) => c.id));
  const at = now.getTime();
  const today = localDay(now);
  const calls = events
    .filter((e) => e.callUrl && !e.allDay && shown.has(e.calendarId))
    .sort((a, b) => a.start.localeCompare(b.start));
  const underWay = calls.filter(
    (e) => Date.parse(e.start) <= at && at < Date.parse(e.end),
  );
  return (
    underWay.at(-1) ??
    calls.find(
      (e) => Date.parse(e.start) > at && localDay(new Date(e.start)) === today,
    )
  );
}

/**
 * The Ctrl+K command that joins the meeting under way or next today, from
 * any view: it asks the host for today's events and opens the call.
 */
export function addJoinCommand({
  api,
  commands,
  connected,
  showNotice,
  onError,
  now = () => new Date(),
}: {
  api: Pick<AriadneBridge, 'call' | 'openExternal'>;
  commands: CommandRegistry;
  connected: () => boolean;
  showNotice: ShowNotice;
  onError: (error: unknown) => void;
  now?: () => Date;
}): void {
  async function join(): Promise<void> {
    const day = localDay(now());
    const [calendars, events] = await Promise.all([
      api.call('calendars.list', undefined),
      api.call('calendars.events', { from: day, to: day }),
    ]);
    const event = callToJoin(events, calendars, now());
    if (!event?.callUrl) {
      showNotice('No meeting with a call link is under way or later today.');
      return;
    }
    joinCall(api, event, onError);
    showNotice(
      `Opening the ${callName(event.callUrl)} call for ${event.title || 'Busy'}.`,
    );
  }
  commands.add({
    id: 'calendar.join',
    title: 'Join the meeting under way or next',
    keywords: ['join', 'call', 'meeting', 'teams', 'meet', 'zoom', 'video'],
    enabled: connected,
    run: () => void join().catch(onError),
  });
}
