// @vitest-environment happy-dom
import type { Calendar, CalendarEvent } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createEventDetails,
  eventButton,
  type EventDetails,
  type ShownEvent,
} from './event-details.ts';
import { linkedText } from './linked-text.ts';

const work: Calendar = {
  id: '00000000-0000-4000-b000-000000000001',
  name: 'Work',
  site: 'outlook.office365.com',
  hasLink: true,
  color: 'blue',
  shown: true,
  syncedAt: null,
  problem: null,
};

const TEAMS = 'https://teams.microsoft.com/l/meetup-join/19%3a1';

const sync: CalendarEvent = {
  id: 'sync',
  calendarId: work.id,
  title: 'Sync',
  location: 'Room 4',
  attendees: Array.from({ length: 12 }, (_, i) => `Person ${i + 1}`),
  allDay: false,
  start: '2026-12-10T09:00:00.000Z',
  end: '2026-12-10T09:30:00.000Z',
  callUrl: TEAMS,
  notePageId: null,
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const made: EventDetails[] = [];

function setup({ fail = 0 } = {}) {
  let events: CalendarEvent[] = [sync];
  const errors: unknown[] = [];
  const call = vi.fn((method: string) => {
    if (method === 'calendars.event') {
      if (fail-- > 0) return Promise.reject(new Error('offline'));
      return Promise.resolve({
        ...sync,
        description: 'Agenda (see https://example.com/a).',
        organizer: 'Ada Lovelace',
      });
    }
    if (method === 'calendars.meetingNote') {
      return Promise.resolve({ page: { id: 'note' }, created: true });
    }
    return Promise.reject(new Error(`Unexpected ${method}`));
  });
  const api = {
    call,
    openExternal: vi.fn(() => Promise.resolve()),
    openWebLink: vi.fn(() => Promise.resolve()),
  };
  const openPage = vi.fn();
  const details = createEventDetails({
    api: api as never,
    find: (ref): ShownEvent | undefined => {
      const event = events.find(
        (e) => e.calendarId === ref.calendarId && e.id === ref.id,
      );
      return event && { event, calendar: work };
    },
    openPage,
    onError: (error) => errors.push(error),
  });
  made.push(details);
  const list = document.createElement('ul');
  const draw = () => {
    list.replaceChildren(
      ...events.map((event) => {
        const item = document.createElement('li');
        item.append(eventButton(event, 'x', event.title));
        return item;
      }),
    );
  };
  draw();
  details.follow(list);
  document.body.replaceChildren(list, details.element);
  const dialog = details.element;
  const button = (name: string) =>
    [...dialog.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent === name,
    )!;
  const open = () =>
    list.querySelector<HTMLButtonElement>('.event-open')!.click();
  return {
    details,
    dialog,
    api,
    call,
    openPage,
    errors,
    button,
    open,
    list,
    setEvents(next: CalendarEvent[]) {
      events = next;
      draw();
      details.render();
    },
  };
}

afterEach(() => {
  for (const details of made.splice(0)) details.close();
  document.body.replaceChildren();
});

describe('event details', () => {
  it('shows the facts, then the description, with Join first in line', async () => {
    const t = setup();
    t.open();
    expect(t.dialog.hidden).toBe(false);
    expect(document.activeElement).toBe(t.button('Join'));
    expect(t.button('Join').title).toBe('Open the Microsoft Teams call');
    expect(t.dialog.querySelector('.event-details-calendar')?.textContent).toBe(
      'Work',
    );
    await flush();
    const facts = [...t.dialog.querySelectorAll('dt')].map(
      (e) => e.textContent,
    );
    expect(facts).toEqual(['When', 'Where', 'Call', 'Organiser', 'Attendees']);
    expect(
      t.dialog.querySelector('.event-details-attendees')?.textContent,
    ).toBe(
      'Person 1, Person 2, Person 3, Person 4, Person 5, Person 6, Person 7, Person 8 and 4 more Show all 12',
    );
    t.button('Show all 12').click();
    expect(
      t.dialog.querySelector('.event-details-attendees')?.textContent,
    ).toContain('Person 12');
    const link = t.dialog.querySelector<HTMLAnchorElement>(
      '.event-details-text a',
    )!;
    expect(link.textContent).toBe('https://example.com/a');
    link.click();
    expect(t.api.openWebLink).toHaveBeenCalledWith('https://example.com/a');
  });

  it('refreshes even a description-only edit without replacing a focused link', async () => {
    const t = setup();
    t.open();
    await flush();
    const link = t.dialog.querySelector<HTMLAnchorElement>(
      '.event-details-text a',
    )!;
    link.focus();
    t.call.mockResolvedValueOnce({
      ...sync,
      description: 'Updated https://example.com/a today',
      organizer: 'Ada Lovelace',
    });
    t.setEvents([{ ...sync }]);
    expect(document.activeElement).toBe(link);
    await flush();
    expect(t.dialog.querySelector('.event-details-text')?.textContent).toBe(
      'Updated https://example.com/a today',
    );
    expect(document.activeElement).toBe(link);
    t.details.render();
    expect(t.call).toHaveBeenCalledTimes(2);
  });

  it('keeps attendees expanded and focused as the meeting changes', async () => {
    const t = setup();
    t.open();
    await flush();
    t.button('Show all 12').click();
    const list = document.activeElement;
    const when = () => t.dialog.querySelector('dd')?.textContent;
    const before = when();
    const moved = {
      ...sync,
      location: 'Room 6',
      start: '2026-12-10T09:15:00.000Z',
      attendees: [...sync.attendees, 'New guest'],
    };
    t.call.mockResolvedValueOnce({
      ...moved,
      organizer: 'Grace',
      description: 'Bring notes',
    });
    t.setEvents([moved]);
    await flush();
    expect(when()).not.toBe(before);
    expect(t.dialog.textContent).toContain('Room 6');
    expect(t.dialog.textContent).toContain('Grace');
    expect(list?.textContent).toContain('New guest');
    expect(document.activeElement).toBe(list);
  });

  it('joins the call and gives focus back to the event', () => {
    const t = setup();
    t.open();
    t.button('Join').click();
    expect(t.api.openExternal).toHaveBeenCalledWith(TEAMS);
    expect(t.dialog.hidden).toBe(true);
    expect(document.activeElement).toBe(t.list.querySelector('.event-open'));
  });

  it('opens the meeting note and closes', async () => {
    const t = setup();
    t.open();
    t.button('Meeting note').click();
    expect(t.button('Opening…').getAttribute('aria-disabled')).toBe('true');
    await flush();
    expect(t.openPage).toHaveBeenCalledWith('note');
    expect(t.dialog.hidden).toBe(true);
  });

  it('says so when a fetch drops the event, and keeps Close available', async () => {
    const t = setup();
    t.open();
    expect(document.activeElement).toBe(t.button('Join'));
    t.setEvents([]);
    await flush();
    expect(t.dialog.textContent).not.toContain('Agenda');
    expect(t.dialog.textContent).not.toContain('Loading…');
    expect(document.activeElement).toBe(
      t.dialog.querySelector('.dialog-title'),
    );
    expect(
      t.dialog.querySelector<HTMLElement>('.event-details-gone')?.hidden,
    ).toBe(false);
    expect(t.button('Join').hidden).toBe(true);
    expect(t.button('Meeting note').hidden).toBe(true);
    expect(t.dialog.querySelector('.dialog-title')?.textContent).toBe('Sync');
    t.button('Close').click();
    expect(t.dialog.hidden).toBe(true);
  });

  it('offers to try again when the description could not load', async () => {
    const t = setup({ fail: 1 });
    t.open();
    await flush();
    expect(
      t.dialog.querySelector('.event-details-description')?.textContent,
    ).toBe('The description could not load. Try again');
    t.button('Try again').focus();
    t.button('Try again').click();
    expect(document.activeElement).toBe(
      t.dialog.querySelector('.dialog-title'),
    );
    await flush();
    expect(
      t.dialog.querySelector('.event-details-text')?.textContent,
    ).toContain('Agenda');
  });

  it('keeps focus on an event a redraw replaced', () => {
    const t = setup();
    t.open();
    t.setEvents([{ ...sync, title: 'Sync moved' }]);
    expect(t.dialog.querySelector('.dialog-title')?.textContent).toBe(
      'Sync moved',
    );
    t.dialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(document.activeElement?.textContent).toBe('Sync moved');
  });

  it('drops a description that lands after the dialog closed', async () => {
    const t = setup();
    t.open();
    t.details.close();
    await flush();
    t.open();
    expect(t.dialog.querySelector('.hint')?.textContent).toBe('Loading…');
  });
});

describe('linkedText', () => {
  it('links web addresses without the sentence around them, as text only', () => {
    const open = vi.fn();
    const box = document.createElement('p');
    box.append(
      linkedText(
        '<b>Hi</b> (see https://example.com/a_(b)), then http://x.test/y.',
        open,
      ),
    );
    expect(box.querySelector('b')).toBeNull();
    expect([...box.querySelectorAll('a')].map((a) => a.textContent)).toEqual([
      'https://example.com/a_(b)',
      'http://x.test/y',
    ]);
    expect(box.textContent).toBe(
      '<b>Hi</b> (see https://example.com/a_(b)), then http://x.test/y.',
    );
    box.querySelector('a')?.click();
    expect(open).toHaveBeenCalledWith('https://example.com/a_(b)');
  });
});
