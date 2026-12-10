// @vitest-environment happy-dom
import type { Calendar, CalendarEvent, Task } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { LAYOUT_KEY } from '../tasks-context.ts';
import { setup, task } from '../tasks-test-setup.ts';

// A Thursday.
const TODAY = '2026-12-10';

const work: Calendar = {
  id: '00000000-0000-4000-b000-000000000001',
  name: 'Work',
  site: 'outlook.office365.com',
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
});
