import type { Calendar } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import {
  createCalendarSource,
  type CalendarApi,
  type CalendarSource,
} from './calendar-source.ts';
import { createCalendarsDialog, syncText } from './calendars-dialog.ts';
import { describeEvent, eventsByDay, type DayEvent } from './day-events.ts';
import {
  createEventDetails,
  eventButton,
  type EventApi,
  type EventDetails,
  type EventDetailsOptions,
  type EventRef,
  type ShownEvent,
} from './event-details.ts';

/** The events of the user's calendars over the task calendar. */
export interface CalendarLayer {
  /** The row of calendars to show or hide, and the button to manage them. */
  readonly legend: HTMLElement;
  /** The dialogs that manage calendars and show an event's details. */
  readonly dialogs: readonly HTMLElement[];
  /** Opens an event's details when one of its buttons in `area` is pressed. */
  follow(area: HTMLElement): void;
  /**
   * Opens the details of a loaded event, giving `opener` focus back when
   * they close; false when no loaded event is `ref`.
   */
  open(ref: EventRef, opener: HTMLElement): boolean;
  /**
   * Draws the legend for the days shown and returns each day's events,
   * loading them when those days are new.
   */
  render(days: readonly string[]): Map<string, DayEvent[]>;
  /** The calendar is hidden: closes the dialogs and stops following changes. */
  close(): void;
  /** Every calendar, so a view can say when there is none. */
  readonly calendars: readonly Calendar[];
  /** The calendars and the events of the days asked for last arrived. */
  readonly ready: boolean;
  /** The last load failed; `retry` tries again. */
  readonly failed: boolean;
  retry(): void;
}

/**
 * Read-only events from calendar subscriptions (Outlook, Google, iCloud) on
 * the task calendar, each calendar in its own colour with a toggle to hide
 * it. A press on an event opens its details. `changed` asks the view to
 * draw again.
 */
export function createCalendarLayer({
  api,
  onError,
  changed,
  openPage,
}: {
  api: CalendarApi & EventApi;
  onError: (error: unknown) => void;
  changed: () => void;
  /** Opens an event's meeting note. */
  openPage: (id: string) => void;
}): CalendarLayer {
  const source = createCalendarSource({ api, onError, changed });
  const dialog = createCalendarsDialog(api, source);
  const details = createEventDetails({
    api,
    find: (ref) => findEvent(source, ref),
    openPage,
    onError,
  });
  const manage = button('Calendars', () => dialog.open(manage), {
    className: 'quiet small calendar-manage',
  });
  manage.setAttribute('aria-haspopup', 'dialog');
  manage.dataset.focusKey = 'calendar:manage';
  const toggles = el('div', { className: 'calendar-toggles' });
  toggles.setAttribute('role', 'group');
  toggles.setAttribute('aria-label', 'Calendars shown');
  const legend = el('div', { className: 'calendar-legend' }, toggles, manage);

  function drawToggles(): void {
    const { calendars } = source;
    toggles.hidden = calendars.length === 0;
    manage.textContent =
      calendars.length === 0 ? 'Add a calendar' : 'Calendars';
    toggles.replaceChildren(
      ...calendars.map((calendar) => {
        const box = el('input', { type: 'checkbox', checked: calendar.shown });
        box.dataset.focusKey = `calendar:${calendar.id}:shown`;
        box.addEventListener('change', () =>
          source.setShown(calendar.id, box.checked),
        );
        const toggle = el(
          'label',
          { className: 'calendar-toggle' },
          box,
          el('span', { textContent: calendar.name }),
        );
        toggle.dataset.color = calendar.color;
        if (calendar.problem || !calendar.hasLink) {
          // Colour never stands alone: the mark has words for everyone.
          toggle.dataset.problem = '';
          toggle.title = syncText(calendar);
          toggle.append(
            el('span', {
              className: 'calendar-toggle-problem',
              textContent: 'not updated',
            }),
          );
        }
        return toggle;
      }),
    );
  }

  return {
    legend,
    dialogs: [dialog.element, details.element],
    follow: (area) => details.follow(area),
    open(ref, opener) {
      if (!findEvent(source, ref)) return false;
      details.open(ref, opener);
      return true;
    },
    render(days) {
      drawToggles();
      dialog.render();
      details.render();
      const first = days[0];
      const last = days.at(-1);
      if (first && last) source.want(first, last);
      return eventsByDay(source.events, source.calendars, days);
    },
    close() {
      dialog.close();
      details.close();
      source.pause();
    },
    get calendars() {
      return source.calendars;
    },
    get ready() {
      return source.ready;
    },
    get failed() {
      return source.failed;
    },
    retry: () => source.retry(),
  };
}

/**
 * The details of `source`'s events, opened by a press on an event's button
 * in `area` and put in `into` when given (else the caller places them).
 */
export function sourceEventDetails(
  source: Pick<CalendarSource, 'events' | 'calendars'>,
  options: Omit<EventDetailsOptions, 'find'> & {
    area: HTMLElement;
    into?: HTMLElement;
  },
): EventDetails {
  const details = createEventDetails({
    ...options,
    find: (ref) => findEvent(source, ref),
  });
  details.follow(options.area);
  options.into?.append(details.element);
  return details;
}

/** The event `ref` names among those loaded, with its calendar. */
function findEvent(
  source: Pick<CalendarSource, 'events' | 'calendars'>,
  ref: EventRef,
): ShownEvent | undefined {
  const event = source.events.find(
    (candidate) =>
      candidate.calendarId === ref.calendarId && candidate.id === ref.id,
  );
  const calendar = source.calendars.find((c) => c.id === ref.calendarId);
  return event && calendar ? { event, calendar } : undefined;
}

/** An event in a day, in its calendar's colour; a press opens its details. */
export function eventItem(shown: DayEvent): HTMLLIElement {
  const text = describeEvent(shown);
  const time = el('span', {
    className: 'calendar-event-time',
    textContent: shown.time ?? '',
  });
  const title = el('span', {
    className: 'calendar-event-title',
    textContent: shown.event.title || 'Busy',
  });
  // Screen readers get the whole event once, with its calendar.
  time.setAttribute('aria-hidden', 'true');
  title.setAttribute('aria-hidden', 'true');
  const open = eventButton(
    shown.event,
    'calendar-event-open',
    time,
    title,
    el('span', { className: 'visually-hidden', textContent: text }),
  );
  const item = el('li', { className: 'calendar-event', title: text }, open);
  item.dataset.color = shown.calendar.color;
  if (shown.event.allDay || shown.time === null) item.dataset.allDay = '';
  return item;
}
