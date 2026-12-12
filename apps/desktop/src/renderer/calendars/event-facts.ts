import {
  addDays,
  callServiceOf,
  type CalendarEvent,
  type CallService,
} from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { linkedText } from './linked-text.ts';

/** Attendees shown before "Show all". */
const FEW_ATTENDEES = 8;

const SERVICE_NAMES: Record<CallService, string> = {
  Teams: 'Microsoft Teams',
  Meet: 'Google Meet',
  Zoom: 'Zoom',
  Webex: 'Webex',
};

/** The name of the service a call link belongs to: "Google Meet". */
export function callName(url: string): string {
  const service = callServiceOf(url);
  return service ? SERVICE_NAMES[service] : 'video';
}

const dayFormat = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
});
const allDayFormat = new Intl.DateTimeFormat(undefined, {
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  year: 'numeric',
  timeZone: 'UTC',
});
const timeFormat = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });

/**
 * When an event is, in this window's zone: "Thursday 10 December 2026,
 * 09:30 – 10:00", with the end's day when it ends on another one. All-day
 * events give their days only.
 */
export function whenText(
  event: Pick<CalendarEvent, 'allDay' | 'start' | 'end'>,
): string {
  if (event.allDay) {
    const day = (iso: string) =>
      allDayFormat.format(new Date(`${iso}T12:00:00Z`));
    const last = addDays(event.end, -1);
    return last <= event.start
      ? `${day(event.start)}, all day`
      : `${day(event.start)} to ${day(last)}`;
  }
  const start = new Date(event.start);
  const end = new Date(event.end);
  const startDay = dayFormat.format(start);
  const endDay = dayFormat.format(end);
  const until =
    endDay === startDay
      ? timeFormat.format(end)
      : `${endDay}, ${timeFormat.format(end)}`;
  return `${startDay}, ${timeFormat.format(start)} – ${until}`;
}

/** A label and its value, as a row of the facts. */
function fact(label: string, ...value: (Node | string)[]): HTMLElement[] {
  return [el('dt', { textContent: label }), el('dd', {}, ...value)];
}

/** Who is invited: the first few, and a button that shows the rest. */
function attendeesPart(attendees: readonly string[]): HTMLElement {
  const list = el('span', { className: 'event-details-attendees' });
  const draw = (all: boolean) => {
    const shown = all ? attendees : attendees.slice(0, FEW_ATTENDEES);
    list.replaceChildren(shown.join(', '));
    const rest = attendees.length - shown.length;
    if (rest > 0) {
      const more = button(
        `Show all ${attendees.length}`,
        () => {
          draw(true);
          list.focus();
        },
        { className: 'quiet small' },
      );
      list.append(` and ${rest} more `, more);
    }
  };
  list.tabIndex = -1;
  draw(false);
  return list;
}

/**
 * The rows of an event's facts: when, where (its links open with
 * `openLink`), its call, organiser and attendees, each only when known.
 */
export function eventFacts(
  event: CalendarEvent,
  organizer: string,
  openLink: (url: string) => void,
): HTMLElement[] {
  const rows = fact('When', whenText(event));
  if (event.location) {
    rows.push(...fact('Where', linkedText(event.location, openLink)));
  }
  if (event.callUrl) rows.push(...fact('Call', callName(event.callUrl)));
  if (organizer) rows.push(...fact('Organiser', organizer));
  if (event.attendees.length > 0) {
    rows.push(...fact('Attendees', attendeesPart(event.attendees)));
  }
  return rows;
}
