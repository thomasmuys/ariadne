import {
  addDays,
  callServiceOf,
  type CalendarEvent,
  type CallService,
} from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { updateLinkedText } from './linked-text.ts';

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
function whenText(event: CalendarEvent): string {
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

function row(facts: HTMLElement, label: string) {
  const name = el('dt', { textContent: label });
  const value = el('dd');
  facts.append(name, value);
  return (text: string, open?: (url: string) => void) => {
    name.hidden = value.hidden = !text;
    if (open) updateLinkedText(value, text, open);
    else if (value.textContent !== text) value.textContent = text;
  };
}

/** Keep interactive rows mounted across changes, including Show all. */
export function eventFacts(
  facts: HTMLElement,
  openLink: (url: string) => void,
) {
  const when = row(facts, 'When');
  const where = row(facts, 'Where');
  const call = row(facts, 'Call');
  const organiser = row(facts, 'Organiser');
  const label = el('dt', { textContent: 'Attendees' });
  const names = document.createTextNode('');
  const list = el(
    'span',
    { className: 'event-details-attendees', tabIndex: -1 },
    names,
  );
  const value = el('dd', {}, list);
  facts.append(label, value);
  let expanded = false;
  let guests: readonly string[] = [];
  const more = button(
    '',
    () => {
      expanded = true;
      drawGuests();
      list.focus();
    },
    { className: 'quiet small' },
  );
  list.append(more);

  function drawGuests(): void {
    label.hidden = value.hidden = guests.length === 0;
    const rest = expanded ? 0 : guests.length - FEW_ATTENDEES;
    const text =
      rest > 0
        ? guests.slice(0, FEW_ATTENDEES).join(', ') + ` and ${rest} more `
        : guests.join(', ');
    if (names.data !== text) names.data = text;
    more.hidden = rest <= 0;
    const caption = rest > 0 ? `Show all ${guests.length}` : '';
    if (more.textContent !== caption) more.textContent = caption;
  }

  return (event: CalendarEvent, organizer: string, reset: boolean) => {
    when(whenText(event));
    where(event.location, openLink);
    call(event.callUrl ? callName(event.callUrl) : '');
    organiser(organizer);
    if (reset) expanded = false;
    guests = event.attendees;
    drawGuests();
  };
}
