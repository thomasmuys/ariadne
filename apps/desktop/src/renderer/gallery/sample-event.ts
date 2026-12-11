import type { Calendar, CalendarEventDetails } from '@ariadne/contracts';
import {
  createEventDetails,
  type EventApi,
  eventButton,
} from '../calendars/event-details.ts';
import { el } from '../dom.ts';

const CALENDAR_ID = '00000000-0000-4000-8000-000000000001';

const CALENDAR: Calendar = {
  id: CALENDAR_ID,
  name: 'Work',
  site: 'calendar.example.com',
  hasLink: true,
  color: 'blue',
  shown: true,
  syncedAt: null,
  problem: null,
};

const EVENT: CalendarEventDetails = {
  id: 'gallery-event',
  calendarId: CALENDAR_ID,
  title: 'Design review',
  location: 'Room 4',
  attendees: ['Ana', 'Ben', 'Chloé'],
  allDay: false,
  start: '2026-12-14T09:30:00Z',
  end: '2026-12-14T10:30:00Z',
  callUrl: 'https://meet.example.com/design-review',
  notePageId: null,
  description:
    'Walk through the gallery in both themes.\nhttps://example.com/agenda',
  organizer: 'Ana',
};

/**
 * Answers the dialog's one question, the event's details, from the sample
 * above; the gallery has no calendar on the host. The cast stands for the
 * bridge's generic `call`, of which this answers only `calendars.event`.
 */
const call = ((method: string) =>
  method === 'calendars.event'
    ? Promise.resolve(EVENT)
    : Promise.reject(
        new Error('The gallery has no host.'),
      )) as EventApi['call'];

const API: EventApi = {
  call,
  openExternal: () => Promise.resolve(),
  openWebLink: () => Promise.resolve(),
};

/** A button that opens the shared event details dialog on a sample event. */
export function sampleEvent(onHide: (close: () => void) => void): HTMLElement {
  const details = createEventDetails({
    api: API,
    find: (ref) =>
      ref.id === EVENT.id ? { event: EVENT, calendar: CALENDAR } : undefined,
    openPage: () => undefined,
    // Only Meeting note can fail, and only because the gallery has no host.
    onError: () => undefined,
  });
  const open = eventButton(EVENT, 'gallery-event', 'Design review, 9:30');
  const area = el('div', {}, open, details.element);
  details.follow(area);
  onHide(() => details.close());
  return area;
}
