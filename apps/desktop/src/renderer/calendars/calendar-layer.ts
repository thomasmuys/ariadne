import type { Calendar } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { createCalendarSource, type CalendarApi } from './calendar-source.ts';
import { createCalendarsDialog, syncText } from './calendars-dialog.ts';
import { describeEvent, eventsByDay, type DayEvent } from './day-events.ts';

/** The events of the user's calendars over the task calendar. */
export interface CalendarLayer {
  /** The row of calendars to show or hide, and the button to manage them. */
  readonly legend: HTMLElement;
  /** The dialog that adds and removes calendars. */
  readonly dialog: HTMLElement;
  /**
   * Draws the legend for the days shown and returns each day's events,
   * loading them when those days are new.
   */
  render(days: readonly string[]): Map<string, DayEvent[]>;
  /** The calendar is hidden: closes the dialog and stops following changes. */
  close(): void;
  /** Every calendar, so a view can say when there is none. */
  readonly calendars: readonly Calendar[];
  /** The calendars and the events of the days asked for last arrived. */
  readonly ready: boolean;
  /** The last load failed; `retry` tries again. */
  readonly failed: boolean;
  retry(): void;
  /** Opens the dialog that adds calendars, with focus back on `opener` after. */
  manage(opener: HTMLElement): void;
}

/**
 * Read-only events from calendar subscriptions (Outlook, Google, iCloud) on
 * the task calendar, each calendar in its own colour with a toggle to hide
 * it. `changed` asks the view to draw again.
 */
export function createCalendarLayer({
  api,
  onError,
  changed,
}: {
  api: CalendarApi;
  onError: (error: unknown) => void;
  changed: () => void;
}): CalendarLayer {
  const source = createCalendarSource({ api, onError, changed });
  const dialog = createCalendarsDialog(api, source);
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
    dialog: dialog.element,
    render(days) {
      drawToggles();
      dialog.render();
      const first = days[0];
      const last = days.at(-1);
      if (first && last) source.want(first, last);
      return eventsByDay(source.events, source.calendars, days);
    },
    close() {
      dialog.close();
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
    manage: (opener) => dialog.open(opener),
  };
}

/** An event in a day: read-only, in its calendar's colour. */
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
  const item = el(
    'li',
    { className: 'calendar-event', title: text },
    time,
    title,
    el('span', { className: 'visually-hidden', textContent: text }),
  );
  item.dataset.color = shown.calendar.color;
  if (shown.event.allDay || shown.time === null) item.dataset.allDay = '';
  return item;
}
