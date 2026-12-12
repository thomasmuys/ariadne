// @vitest-environment happy-dom
import type { Calendar, CalendarEvent, Task } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { LAYOUT_KEY } from '../tasks/tasks-context.ts';
import { setup, task } from '../tasks/tasks-test-setup.ts';

// A Thursday.
const TODAY = '2026-12-10';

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

const allDay = (title: string, start: string, end: string): CalendarEvent => ({
  id: title,
  calendarId: work.id,
  title,
  location: '',
  attendees: [],
  callUrl: null,
  notePageId: null,
  allDay: true,
  start,
  end,
});

async function calendarView(
  tasks: Task[],
  calendars: Calendar[],
  events: CalendarEvent[],
) {
  const stored = new Map([[LAYOUT_KEY, 'calendar']]);
  const t = setup(tasks, stored, { today: () => TODAY });
  t.setCalendars(calendars, events);
  await t.view.show();
  await t.settle();
  await t.settle();
  const day = (date: string) =>
    t.root.querySelector<HTMLElement>(`.calendar-day[data-day="${date}"]`)!;
  const eventsIn = (date: string) =>
    [...day(date).querySelectorAll('.calendar-event-title')].map(
      (span) => span.textContent,
    );
  const buttonNamed = (text: string) =>
    [...t.root.querySelectorAll('button')].find((b) => b.textContent === text)!;
  return { ...t, day, eventsIn, buttonNamed };
}

describe('calendar events in the task calendar', () => {
  it("shows the calendar's events beside the tasks due that day", async () => {
    const t = await calendarView(
      [{ ...task('Send invoice', 'todo', 0), dueDate: TODAY }],
      [work],
      [allDay('Offsite', TODAY, '2026-12-12')],
    );
    expect(
      t.calls.find((c) => c.method === 'calendars.events')?.params,
    ).toEqual({ from: '2026-11-30', to: '2027-01-03' });
    expect(t.eventsIn(TODAY)).toEqual(['Offsite']);
    expect(t.eventsIn('2026-12-11')).toEqual(['Offsite']);
    expect(
      t.day(TODAY).querySelector('.calendar-task-title')?.textContent,
    ).toBe('Send invoice');
    const item = t.day(TODAY).querySelector<HTMLElement>('.calendar-event')!;
    expect(item.dataset.color).toBe('blue');
    expect(item.textContent).toContain('All day: Offsite (Work)');
    expect(t.errors).toEqual([]);
  });

  it('refreshes an open event on host changes and reports its removal', async () => {
    const event = allDay('Offsite', TODAY, '2026-12-11');
    const t = await calendarView([], [work], [event]);
    const call = t.api.call;
    let description = 'First draft';
    t.api.call = async (method: string, params?: unknown) =>
      method === 'calendars.event'
        ? { ...event, description, organizer: 'Ada' }
        : call(method, params);
    const changed = () =>
      t.emit({ type: 'event', event: 'calendars.changed', data: {} });
    t.day(TODAY).querySelector<HTMLButtonElement>('.event-open')!.click();
    const dialog = t.root.querySelector<HTMLElement>(
      '.event-details-backdrop',
    )!;
    await t.settle();
    expect(dialog.textContent).toContain('First draft');
    const close = [...dialog.querySelectorAll('button')].find(
      (b) => b.textContent === 'Close',
    )!;
    close.focus();
    description = 'Final agenda';
    t.setCalendars([work], [{ ...event }]);
    changed();
    await vi.waitFor(() =>
      expect(dialog.textContent).toContain('Final agenda'),
    );
    expect(document.activeElement).toBe(close);
    t.setCalendars([work], []);
    changed();
    await vi.waitFor(() =>
      expect(
        dialog.querySelector<HTMLElement>('.event-details-gone')?.hidden,
      ).toBe(false),
    );
    expect(document.activeElement).toBe(close);
    close.click();
    expect(dialog.hidden).toBe(true);
  });

  it('hides a calendar at once with its toggle and remembers it', async () => {
    const t = await calendarView(
      [],
      [work],
      [allDay('Offsite', TODAY, '2026-12-11')],
    );
    const toggle = t.root.querySelector<HTMLInputElement>(
      '.calendar-toggle input',
    )!;
    expect(toggle.closest('label')?.textContent).toBe('Work');
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
    expect(t.eventsIn(TODAY)).toEqual([]);
    await t.settle();
    expect(
      t.calls.find((c) => c.method === 'calendars.update')?.params,
    ).toEqual({ id: work.id, shown: false });
    expect(t.eventsIn(TODAY)).toEqual([]);
    expect(
      t.root.querySelector<HTMLInputElement>('.calendar-toggle input')!.checked,
    ).toBe(false);
  });

  it('folds a busy day, keeping the events in sight', async () => {
    const t = await calendarView(
      [
        { ...task('Report', 'todo', 0), dueDate: TODAY },
        { ...task('Invoice', 'todo', 1), dueDate: TODAY },
      ],
      [work],
      [
        allDay('Offsite', TODAY, '2026-12-11'),
        allDay('Holiday', TODAY, '2026-12-11'),
      ],
    );
    expect(t.eventsIn(TODAY)).toEqual(['Holiday', 'Offsite']);
    expect(t.day(TODAY).querySelectorAll('.calendar-task')).toHaveLength(0);
    expect(t.day(TODAY).querySelector('.calendar-more')?.textContent).toBe(
      '+2 more',
    );
  });

  it('adds a calendar by its webcal link, and refuses something else', async () => {
    const t = await calendarView([], [], []);
    const opener = t.buttonNamed('Add a calendar');
    opener.click();
    const dialog = t.root.querySelector<HTMLElement>('.calendars-backdrop')!;
    expect(dialog.hidden).toBe(false);
    const link = dialog.querySelector<HTMLInputElement>('.calendar-new-link')!;
    const form = dialog.querySelector('form')!;

    link.value = 'my work calendar';
    form.requestSubmit();
    expect(dialog.querySelector('[role="alert"]')?.textContent).toContain(
      'webcal://',
    );
    expect(t.calls.some((c) => c.method === 'calendars.add')).toBe(false);

    link.value = 'webcal://outlook.office365.com/owa/calendar/abc/calendar.ics';
    form.requestSubmit();
    await t.settle();
    await t.settle();
    expect(t.calls.find((c) => c.method === 'calendars.add')?.params).toEqual({
      url: 'https://outlook.office365.com/owa/calendar/abc/calendar.ics',
    });
    expect(
      [...dialog.querySelectorAll<HTMLInputElement>('.calendar-name')].map(
        (input) => input.value,
      ),
    ).toEqual(['Work']);
    expect(dialog.querySelector('.calendar-sync')?.textContent).toContain(
      'outlook.office365.com',
    );
    expect(link.value).toBe('');

    // Hiding the task view closes the dialog.
    t.view.hide();
    expect(dialog.hidden).toBe(true);
  });

  it('renames and removes a calendar in the dialog', async () => {
    const t = await calendarView([], [work], []);
    t.buttonNamed('Calendars').click();
    const dialog = t.root.querySelector<HTMLElement>('.calendars-backdrop')!;
    const name = dialog.querySelector<HTMLInputElement>('.calendar-name')!;
    name.focus();
    name.value = 'Office';
    name.dispatchEvent(new Event('input', { bubbles: true }));
    name.blur();
    await t.settle();
    expect(
      t.calls.find((c) => c.method === 'calendars.update')?.params,
    ).toEqual({ id: work.id, name: 'Office' });
    expect(t.root.querySelector('.calendar-toggle')?.textContent).toBe(
      'Office',
    );

    const remove = [...dialog.querySelectorAll('button')].find(
      (b) => b.textContent === 'Remove',
    )!;
    remove.click();
    remove.click();
    await t.settle();
    expect(
      t.calls.find((c) => c.method === 'calendars.remove')?.params,
    ).toEqual({ id: work.id });
    expect(dialog.querySelectorAll('.calendar-row')).toHaveLength(0);
    expect(t.buttonNamed('Add a calendar')).toBeDefined();
  });

  it('asks for the list again when a toggle overtook its answer', async () => {
    const t = await calendarView([], [work], []);
    const call = t.api.call;
    let answer!: () => void;
    t.api.call = async (method: string, params?: unknown) => {
      if (method === 'calendars.list') {
        await new Promise<void>((resolve) => (answer = resolve));
      }
      return call(method, params);
    };
    t.emit({ type: 'event', event: 'calendars.changed', data: {} });
    await new Promise((resolve) => setTimeout(resolve, 150));
    const lists = () =>
      t.calls.filter((c) => c.method === 'calendars.list').length;
    const before = lists();
    const toggle = t.root.querySelector<HTMLInputElement>(
      '.calendar-toggle input',
    )!;
    toggle.checked = false;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
    answer();
    await t.settle();
    await t.settle();
    answer();
    await t.settle();
    // The overtaken answer, then the list asked for again.
    expect(lists()).toBe(before + 2);
    expect(t.errors).toEqual([]);
  });

  it('leaves the other layouts alone when calendars change', async () => {
    const t = await calendarView([], [work], []);
    t.root.querySelector<HTMLButtonElement>('[data-layout="list"]')!.click();
    const before = t.calls.length;
    t.emit({ type: 'event', event: 'calendars.changed', data: {} });
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(t.calls.length).toBe(before);
    t.root
      .querySelector<HTMLButtonElement>('[data-layout="calendar"]')!
      .click();
    await t.settle();
    expect(t.calls.slice(before).map((c) => c.method)).toContain(
      'calendars.list',
    );
  });
});
