import { sourceEventDetails } from '../calendars/calendar-layer.ts';
import {
  createCalendarSource,
  type CalendarApi,
} from '../calendars/calendar-source.ts';
import { describeEvent } from '../calendars/day-events.ts';
import {
  eventButton,
  joinCall,
  type EventApi,
} from '../calendars/event-details.ts';
import { callName } from '../calendars/event-facts.ts';
import { localDay } from '../daily-note.ts';
import { button, el, keepingFocus } from '../dom.ts';
import { createEmptyState } from '../empty-state.ts';
import { holdWhilePressed } from '../press-guard.ts';
import { agendaRows, type AgendaRow } from './agenda.ts';
import { latestAnswer } from '../latest-answer.ts';

/** How often the agenda checks which event is now and next. */
const TICK_MS = 30_000;

export interface AgendaOptions {
  api: CalendarApi & EventApi;
  /** The section's class, which gives it the look of where it sits. */
  className: string;
  openPage(id: string): void;
  /**
   * Opens Settings at Calendars, for the empty state shown when no calendar
   * is added. Left out, the section hides instead.
   */
  addCalendar?: () => void;
  onError(error: unknown): void;
  now?: () => Date;
}

export interface Agenda {
  /** The section: a heading and today's events. */
  readonly element: HTMLElement;
  /**
   * An event's details, a dialog for the view to place outside the section,
   * whose styles would reach into it.
   */
  readonly dialog: HTMLElement;
  /** Loads today's events and follows them, and the clock, until `hide`. */
  show(): void;
  /** Hides the section, stops following, and drops notes on their way. */
  hide(): void;
}

let agendas = 0;
/** What `drawn` holds while the agenda says "Loading…". */
const LOADING = 'loading';

/** The words a screen reader hears for a row, and its tooltip. */
function rowText(row: AgendaRow): string {
  const mark =
    row.mark === 'now' ? 'Now: ' : row.mark === 'next' ? 'Next: ' : '';
  return `${mark}${describeEvent(row)}`;
}

/**
 * Today's events from the user's calendars, in time order, with the one
 * under way (or the next) marked and a Join button when it has a call.
 * Each event opens its details, and has a Meeting note button that makes
 * its note, or opens the one it has.
 */
export function createAgenda(options: AgendaOptions): Agenda {
  const { api, onError, now = () => new Date() } = options;
  const headingId = `agenda-heading-${++agendas}`;
  const heading = el('h2', { id: headingId, textContent: 'Agenda' });
  const body = el('div');
  const element = el(
    'section',
    { className: `agenda ${options.className}` },
    heading,
    body,
  );
  element.setAttribute('aria-labelledby', headingId);
  element.hidden = true;

  let visible = false;
  let day = localDay(now());
  let timer: ReturnType<typeof setInterval> | undefined;
  /** Every show and hide drops it, so a note asked for earlier doesn't open. */
  const visits = latestAnswer();
  /** Events whose meeting note is on its way, by `calendar/event`. */
  const making = new Set<string>();
  let drawn: string | undefined;

  const source = createCalendarSource({ api, onError, changed: draw });
  const guard = holdWhilePressed(element, draw);
  const details = sourceEventDetails(source, {
    api,
    openPage: (id) => options.openPage(id),
    onError,
    area: body,
  });

  function draw(): void {
    if (!visible) return;
    details.render();
    if (guard.held()) return;
    const { calendars, events, failed } = source;
    const ready = source.ready || failed;
    // A new day's events are on their way: keep the rows (and focus) until
    // they arrive, rather than flash "Loading…".
    if (!ready && drawn !== undefined && drawn !== LOADING) return;
    const rows = ready
      ? agendaRows(events, calendars, { day, now: now() })
      : [];
    const key = drawKey(
      { ready, failed, calendars: calendars.length, rows },
      making,
    );
    if (key === drawn) return;
    drawn = ready ? key : LOADING;
    const none = ready && calendars.length === 0;
    element.hidden = none && !options.addCalendar;
    const parts = agendaContent({
      ready,
      failed,
      retry: () => source.retry(),
      none,
      rows,
      addCalendar: options.addCalendar,
      busy: (row) => making.has(noteKey(row)),
      openNote: (row) => void openNote(row),
      join: (row) => joinCall(api, row.event, onError),
    });
    keepingFocus(body, () => body.replaceChildren(...parts));
  }

  async function openNote(row: AgendaRow): Promise<void> {
    const key = noteKey(row);
    if (making.has(key)) return;
    const asked = visits.last();
    making.add(key);
    draw();
    try {
      const { page } = await api.call('calendars.meetingNote', {
        calendarId: row.event.calendarId,
        eventId: row.event.id,
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
      if (!asked.stale()) options.openPage(page.id);
    } catch (error) {
      onError(error);
    } finally {
      making.delete(key);
      draw();
    }
  }

  /** Today may have moved on: follow the new day's events. */
  function tick(): void {
    const today = localDay(now());
    if (today !== day) {
      day = today;
      source.want(day, day);
    }
    draw();
  }

  return {
    element,
    dialog: details.element,
    show() {
      if (visible) return;
      visible = true;
      visits.drop();
      drawn = undefined;
      day = localDay(now());
      source.want(day, day);
      draw();
      timer = setInterval(tick, TICK_MS);
    },
    hide() {
      if (!visible) return;
      visible = false;
      visits.drop();
      details.close();
      element.hidden = true;
      clearInterval(timer);
      source.pause();
    },
  };
}

/** What the agenda shows, to skip redraws that change nothing. */
function drawKey(
  shown: {
    ready: boolean;
    failed: boolean;
    calendars: number;
    rows: AgendaRow[];
  },
  making: ReadonlySet<string>,
): string {
  return JSON.stringify([
    shown.ready,
    shown.failed,
    shown.calendars,
    shown.rows.map((r) => [
      r.event.calendarId,
      r.event.id,
      r.event.title,
      r.event.location,
      r.event.callUrl,
      r.calendar.color,
      r.when,
      r.mark,
      r.past,
      r.event.notePageId,
      making.has(noteKey(r)),
    ]),
  ]);
}

const noteKey = (row: AgendaRow) => `${row.event.calendarId}/${row.event.id}`;

/** What the agenda draws: its state, and what a row's button does. */
interface ContentState {
  ready: boolean;
  /** The calendars or events could not load. */
  failed: boolean;
  retry(): void;
  /** No calendar is added. */
  none: boolean;
  rows: AgendaRow[];
  addCalendar: (() => void) | undefined;
  busy(row: AgendaRow): boolean;
  openNote(row: AgendaRow): void;
  join(row: AgendaRow): void;
}

/** The agenda's body: loading, an empty state, or the list of events. */
function agendaContent(state: ContentState): HTMLElement[] {
  const { ready, none, rows, addCalendar } = state;
  if (!ready) return [el('p', { className: 'hint', textContent: 'Loading…' })];
  if (state.failed) {
    return [
      createEmptyState({
        compact: true,
        text: "Today's events could not load.",
        action: { label: 'Try again', run: () => state.retry() },
      }).element,
    ];
  }
  if (none) {
    return addCalendar
      ? [
          createEmptyState({
            compact: true,
            text: "Add a calendar in Settings to see today's events here.",
            action: { label: 'Add a calendar', run: addCalendar },
          }).element,
        ]
      : [];
  }
  if (rows.length === 0) {
    return [
      el('p', {
        className: 'hint',
        textContent: 'Nothing on your calendars today.',
      }),
    ];
  }
  const list = el(
    'ul',
    { className: 'agenda-list' },
    ...rows.map((row) => agendaItem(row, state)),
  );
  list.setAttribute('aria-label', 'Agenda');
  return [list];
}

/** An event: when, what and where, in its calendar's colour. */
function agendaItem(row: AgendaRow, state: ContentState): HTMLLIElement {
  const text = rowText(row);
  const optional = (className: string, textContent: string | undefined) =>
    textContent ? [el('span', { className, textContent })] : [];
  const parts = [
    el('span', { className: 'agenda-when', textContent: row.when }),
    el('span', {
      className: 'agenda-title',
      textContent: row.event.title || 'Busy',
    }),
    ...optional('agenda-where', row.event.location),
    ...optional(
      'agenda-mark',
      row.mark && (row.mark === 'now' ? 'Now' : 'Next'),
    ),
  ];
  // Screen readers hear the whole event once, with its calendar.
  for (const part of parts) part.setAttribute('aria-hidden', 'true');
  const li = el(
    'li',
    { className: 'agenda-item', title: text },
    el('span', { className: 'agenda-dot' }),
    eventButton(
      row.event,
      'agenda-event',
      ...parts,
      el('span', { className: 'visually-hidden', textContent: text }),
    ),
  );
  li.dataset.color = row.calendar.color;
  if (row.past) li.dataset.past = '';
  if (row.mark) li.dataset.mark = row.mark;
  if (row.mark && row.event.callUrl) li.append(joinButton(row, state));
  li.append(noteButton(row, state));
  return li;
}

/** Join: opens the call of the meeting under way or next. */
function joinButton(row: AgendaRow, state: ContentState): HTMLButtonElement {
  const service = row.event.callUrl ? callName(row.event.callUrl) : 'video';
  const join = button('Join', () => state.join(row), {
    className: 'small agenda-join',
    title: `Open the ${service} call`,
  });
  join.dataset.focusKey = `join:${noteKey(row)}`;
  join.setAttribute(
    'aria-label',
    `Join the ${service} call for ${row.event.title || 'Busy'}`,
  );
  return join;
}

/** Meeting note: makes the event's note, or opens the one it has. */
function noteButton(row: AgendaRow, state: ContentState): HTMLButtonElement {
  const busy = state.busy(row);
  const title = row.event.title || 'Busy';
  const note = button(
    busy ? 'Opening…' : 'Meeting note',
    () => state.openNote(row),
    { className: 'quiet small agenda-note' },
  );
  note.dataset.focusKey = `note:${noteKey(row)}`;
  note.setAttribute(
    'aria-label',
    row.event.notePageId
      ? `Open the meeting note for ${title}`
      : `Make a meeting note for ${title}`,
  );
  // Busy, it keeps focus: `disabled` would drop it to the page.
  if (busy) note.setAttribute('aria-disabled', 'true');
  return note;
}
