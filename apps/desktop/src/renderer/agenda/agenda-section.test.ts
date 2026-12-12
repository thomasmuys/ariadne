// @vitest-environment happy-dom
import type { Calendar, CalendarEvent, HostEvent } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAgenda, type Agenda } from './agenda-section.ts';

// 10 December 2026, 10:30 local time.
const NOW = new Date(2026, 11, 10, 10, 30);
const at = (hour: number, minute = 0) =>
  new Date(2026, 11, 10, hour, minute).toISOString();

const work: Calendar = {
  id: '00000000-0000-4000-b000-000000000001',
  name: 'Work',
  site: 'outlook.office365.com',
  hasLink: true,
  color: 'blue',
  shown: true,
  syncedAt: '2026-12-10T08:00:00.000Z',
  problem: null,
};

const event = (
  title: string,
  start: string,
  end: string,
  fields: Partial<CalendarEvent> = {},
): CalendarEvent => ({
  id: title,
  calendarId: work.id,
  title,
  location: '',
  attendees: [],
  allDay: !start.includes('T'),
  start,
  end,
  callUrl: null,
  notePageId: null,
  ...fields,
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
/** Every agenda made, hidden after each test so none keeps its clock. */
const made: Agenda[] = [];

function setup({
  calendars = [work],
  events = [] as CalendarEvent[],
  addCalendar = undefined as (() => void) | undefined,
  /** How many `calendars.events` calls fail before one works. */
  failures = 0,
} = {}) {
  const errors: unknown[] = [];
  const listeners = new Set<(event: HostEvent) => void>();
  /** The meeting note answer, held until the test lets it go. */
  let release: (() => void) | undefined;
  const call = vi.fn((method: string, params?: unknown) => {
    if (method === 'calendars.list') return Promise.resolve(calendars);
    if (method === 'calendars.events') {
      if (failures-- > 0) return Promise.reject(new Error('offline'));
      return Promise.resolve(events);
    }
    if (method === 'calendars.event') {
      const { eventId } = params as { eventId: string };
      const found = events.find((e) => e.id === eventId);
      return Promise.resolve(
        found && {
          ...found,
          description: `About ${found.title}: https://example.com/doc`,
          organizer: 'Ada',
        },
      );
    }
    if (method === 'calendars.meetingNote') {
      const { eventId } = params as { eventId: string };
      return new Promise((resolve) => {
        release = () =>
          resolve({ page: { id: `page-of-${eventId}` }, created: true });
      });
    }
    return Promise.reject(new Error(`Unexpected ${method}`));
  });
  const openPage = vi.fn();
  const openExternal = vi.fn(() => Promise.resolve());
  const openWebLink = vi.fn(() => Promise.resolve());
  const agenda = createAgenda({
    api: {
      call,
      openExternal,
      openWebLink,
      onHostEvent: (listener: (event: HostEvent) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    } as never,
    className: 'home-section',
    openPage,
    ...(addCalendar ? { addCalendar } : {}),
    onError: (error) => errors.push(error),
    now: () => NOW,
  });
  made.push(agenda);
  document.body.replaceChildren(agenda.element, agenda.dialog);
  const texts = (selector: string) =>
    [...agenda.element.querySelectorAll(selector)].map((e) => e.textContent);
  const noteButton = (title: string) =>
    [...agenda.element.querySelectorAll<HTMLElement>('.agenda-item')]
      .find(
        (item) => item.querySelector('.agenda-title')?.textContent === title,
      )
      ?.querySelector<HTMLButtonElement>('.agenda-note');
  return {
    agenda,
    call,
    openPage,
    openExternal,
    openWebLink,
    errors,
    texts,
    noteButton,
    release: () => release?.(),
  };
}

afterEach(() => {
  for (const agenda of made.splice(0)) agenda.hide();
  document.body.replaceChildren();
});

describe('agenda', () => {
  it('offers Join on the meeting under way when it has a call link', async () => {
    const meet = 'https://meet.google.com/abc-defg-hij';
    const t = setup({
      events: [
        event('Review', at(10), at(11), { callUrl: meet }),
        event('Later call', at(14), at(15), {
          callUrl: 'https://zoom.us/j/1',
        }),
      ],
    });
    t.agenda.show();
    await flush();
    await flush();
    const joins = [
      ...t.agenda.element.querySelectorAll<HTMLButtonElement>('.agenda-join'),
    ];
    // Only the marked one: the later call is neither now nor next.
    expect(joins.map((b) => b.getAttribute('aria-label'))).toEqual([
      'Join the Google Meet call for Review',
    ]);
    joins[0]?.click();
    expect(t.openExternal).toHaveBeenCalledWith(meet);
  });

  it('opens an event in its details, with its description and links', async () => {
    const t = setup({
      events: [event('Review', at(10), at(11), { location: 'Room 4' })],
    });
    t.agenda.show();
    await flush();
    await flush();
    const open = t.agenda.element.querySelector<HTMLButtonElement>(
      '.agenda-item .event-open',
    )!;
    open.click();
    const dialog = t.agenda.dialog;
    expect(dialog.hidden).toBe(false);
    expect(dialog.querySelector('.dialog-title')?.textContent).toBe('Review');
    expect(dialog.querySelector('.hint')?.textContent).toBe('Loading…');
    await flush();
    expect(
      [...dialog.querySelectorAll('dt, dd')].map((e) => e.textContent),
    ).toEqual(expect.arrayContaining(['Where', 'Room 4', 'Organiser', 'Ada']));
    dialog.querySelector<HTMLAnchorElement>('.event-details-text a')?.click();
    expect(t.openWebLink).toHaveBeenCalledWith('https://example.com/doc');
    // No call link: no Join, and focus starts on the title.
    expect(
      dialog.querySelector<HTMLButtonElement>('button.primary')?.hidden,
    ).toBe(true);
    dialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(dialog.hidden).toBe(true);
    expect(document.activeElement).toBe(open);
  });

  it("lists today's events with the one under way marked", async () => {
    const t = setup({
      events: [
        event('Review', at(10), at(11), { location: 'Room 4' }),
        event('Standup', at(9), at(9, 15)),
        event('Holiday', '2026-12-10', '2026-12-11'),
      ],
    });
    t.agenda.show();
    expect(t.texts('.hint')).toEqual(['Loading…']);
    await flush();
    await flush();
    expect(t.agenda.element.hidden).toBe(false);
    expect(t.texts('.agenda-title')).toEqual(['Holiday', 'Standup', 'Review']);
    expect(t.texts('.agenda-where')).toEqual(['Room 4']);
    expect(t.texts('.agenda-mark')).toEqual(['Now']);
    const items = [
      ...t.agenda.element.querySelectorAll<HTMLElement>('.agenda-item'),
    ];
    expect(items.map((i) => i.dataset.past !== undefined)).toEqual([
      false,
      true,
      false,
    ]);
    expect(items[2]?.querySelector('.visually-hidden')?.textContent).toMatch(
      /^Now: .*Review, Room 4 \(Work\)$/,
    );
    expect(t.texts('.agenda-note')).toEqual([
      'Meeting note',
      'Meeting note',
      'Meeting note',
    ]);
    expect(t.call).toHaveBeenCalledWith('calendars.events', {
      from: '2026-12-10',
      to: '2026-12-10',
    });
  });

  it('says when the events could not load, and tries again', async () => {
    const t = setup({ events: [event('Review', at(10), at(11))], failures: 1 });
    t.agenda.show();
    await flush();
    await flush();
    expect(t.errors).toHaveLength(1);
    expect(t.texts('.empty-state-text')).toEqual([
      "Today's events could not load.",
    ]);
    t.agenda.element
      .querySelector<HTMLButtonElement>('.empty-state button')!
      .click();
    await flush();
    await flush();
    expect(t.texts('.agenda-title')).toEqual(['Review']);
  });

  it('says so on a day without events', async () => {
    const t = setup();
    t.agenda.show();
    await flush();
    expect(t.texts('.hint')).toEqual(['Nothing on your calendars today.']);
  });

  it('hides without calendars, unless it can offer to add one', async () => {
    const quiet = setup({ calendars: [] });
    quiet.agenda.show();
    await flush();
    expect(quiet.agenda.element.hidden).toBe(true);

    const addCalendar = vi.fn();
    const t = setup({ calendars: [], addCalendar });
    t.agenda.show();
    await flush();
    expect(t.agenda.element.hidden).toBe(false);
    t.agenda.element
      .querySelector<HTMLButtonElement>('.empty-state button')!
      .click();
    expect(addCalendar).toHaveBeenCalled();
  });

  it('makes the meeting note once and opens it', async () => {
    const t = setup({ events: [event('Review', at(10), at(11))] });
    t.agenda.show();
    await flush();
    await flush();
    t.noteButton('Review')!.click();
    t.noteButton('Review')!.click();
    expect(t.noteButton('Review')!.textContent).toBe('Opening…');
    expect(t.noteButton('Review')!.getAttribute('aria-disabled')).toBe('true');
    const asked = t.call.mock.calls.filter(
      ([method]) => method === 'calendars.meetingNote',
    );
    expect(asked).toHaveLength(1);
    expect(asked[0]?.[1]).toEqual({
      calendarId: work.id,
      eventId: 'Review',
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    });
    t.release();
    await flush();
    expect(t.errors).toEqual([]);
    expect(t.openPage).toHaveBeenCalledWith('page-of-Review');
    expect(t.noteButton('Review')!.textContent).toBe('Meeting note');
  });

  it('names the note it would open, and drops one that arrives after leaving', async () => {
    const t = setup({
      events: [
        event('Review', at(10), at(11), {
          notePageId: '00000000-0000-4000-8000-000000000009',
        }),
      ],
    });
    t.agenda.show();
    await flush();
    await flush();
    expect(t.noteButton('Review')!.getAttribute('aria-label')).toBe(
      'Open the meeting note for Review',
    );
    t.noteButton('Review')!.click();
    t.agenda.hide();
    expect(t.agenda.element.hidden).toBe(true);
    t.release();
    await flush();
    expect(t.openPage).not.toHaveBeenCalled();
  });
});
