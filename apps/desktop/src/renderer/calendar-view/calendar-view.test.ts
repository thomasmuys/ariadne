// @vitest-environment happy-dom
import type { Calendar, CalendarEvent, Task } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NoticeAction } from '../notice.ts';
import { task } from '../tasks/tasks-test-setup.ts';
import { CALENDAR_RANGE_KEY } from './calendar-range.ts';
import { createCalendarView, type CalendarView } from './calendar-view.ts';

// Thursday 10 December 2026, 10:30 local time.
const NOW = new Date(2026, 11, 10, 10, 30);
const TODAY = '2026-12-10';
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute).toISOString();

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

const due = (
  title: string,
  day: string | null,
  fields: Partial<Task> = {},
) => ({
  ...task(title, 'todo', 0),
  dueDate: day,
  ...fields,
});

const flush = async () => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
};
const made: CalendarView[] = [];

function setup({
  calendars = [work],
  events = [] as CalendarEvent[],
  tasks = [] as Task[],
  project = undefined as string | undefined,
  stored = new Map<string, string>(),
  failCalendars = 0,
  refuseMoves = false,
  clock = { now: NOW },
} = {}) {
  const errors: unknown[] = [];
  const notices: { text: string; action?: NoticeAction }[] = [];
  let list = tasks;
  const call = vi.fn((method: string, params?: unknown) => {
    if (method === 'calendars.list') {
      if (failCalendars-- > 0) return Promise.reject(new Error('offline'));
      return Promise.resolve(calendars);
    }
    if (method === 'calendars.events') return Promise.resolve(events);
    if (method === 'calendars.event') {
      const { eventId } = params as { eventId: string };
      const found = events.find((e) => e.id === eventId);
      return Promise.resolve(
        found && { ...found, description: '', organizer: '' },
      );
    }
    if (method === 'tasks.setFields') {
      if (refuseMoves) return Promise.reject(new Error('No such task.'));
      const { id, dueDate } = params as { id: string; dueDate: string };
      const saved = { ...list.find((t) => t.id === id)!, dueDate };
      return Promise.resolve(saved);
    }
    return Promise.reject(new Error(`Unexpected ${method}`));
  });
  const root = document.createElement('section');
  root.id = 'calendar';
  document.body.replaceChildren(root);
  const openTask = vi.fn();
  const loadTasks = vi.fn(() => Promise.resolve());
  const view = createCalendarView({
    root,
    api: {
      call,
      onHostEvent: () => () => {},
    } as never,
    tasks: () => list,
    project: () => project,
    openTask,
    openPage: () => {},
    takeTask: (saved) => {
      list = list.map((t) => (t.id === saved.id ? saved : t));
    },
    loadTasks,
    showNotice: (text, action) =>
      notices.push({ text, ...(action ? { action } : {}) }),
    onError: (error) => errors.push(error),
    storage: {
      getItem: (key) => stored.get(key) ?? null,
      setItem: (key, value) => void stored.set(key, value),
    },
    now: () => clock.now,
  });
  made.push(view);
  const texts = (selector: string, within: ParentNode = root) =>
    [...within.querySelectorAll(selector)].map((e) => e.textContent);
  const column = (day: string) =>
    [...root.querySelectorAll<HTMLElement>('.time-day')].find((c) =>
      c.getAttribute('aria-label')?.includes(String(Number(day.slice(8)))),
    )!;
  const press = (key: string, init: KeyboardEventInit = {}, target?: Element) =>
    (target ?? document.activeElement ?? root).dispatchEvent(
      new KeyboardEvent('keydown', { key, bubbles: true, ...init }),
    );
  return {
    view,
    root,
    call,
    errors,
    notices,
    stored,
    openTask,
    loadTasks,
    texts,
    column,
    press,
    tasks: () => list,
    setTasks: (next: Task[]) => (list = next),
    title: () => root.querySelector('.calendar-title')?.textContent,
  };
}

afterEach(() => {
  for (const view of made.splice(0)) view.hide();
  document.body.replaceChildren();
});

describe('the Calendar view', () => {
  it('opens on this week with timed events on the grid and all-day ones on top', async () => {
    const t = setup({
      events: [
        event('Standup', at(10, 9), at(10, 9, 15)),
        event('Review', at(10, 9), at(10, 11)),
        event('Offsite', '2026-12-08', '2026-12-10'),
      ],
      tasks: [due('Send invoice', TODAY), due('Later', '2026-12-20')],
    });
    t.view.show();
    await flush();
    expect(t.call).toHaveBeenCalledWith('calendars.events', {
      from: '2026-12-07',
      to: '2026-12-13',
    });
    expect(t.texts('.time-day-name').length).toBe(7);
    // Today is marked, and only today has the line at now.
    const today = t.root.querySelector('[aria-current="date"]');
    expect(today?.getAttribute('aria-label')).toContain('today');
    expect(t.column(TODAY).dataset.today).toBe('');
    expect(t.column(TODAY).querySelector('.time-now')).not.toBeNull();
    expect(t.root.querySelectorAll('.time-now')).toHaveLength(1);
    // The two events overlap, so they sit side by side.
    const blocks = [
      ...t.column(TODAY).querySelectorAll<HTMLElement>('.time-event'),
    ];
    expect(
      blocks.map((b) => b.querySelector('.time-event-title')?.textContent),
    ).toEqual(['Review', 'Standup']);
    expect(blocks.map((b) => [b.style.left, b.style.width])).toEqual([
      ['0%', '50%'],
      ['50%', '50%'],
    ]);
    expect(blocks[0]?.dataset.color).toBe('blue');
    expect(blocks[1]?.textContent).toContain('Standup (Work)');
    // The offsite spans Tuesday and Wednesday; the task sits on Thursday.
    const bar = t.root.querySelector<HTMLElement>('.time-all-day-event')!;
    expect(bar.textContent).toContain('Offsite');
    expect(bar.style.gridColumn).toBe('2 / 4');
    const chip = t.root.querySelector<HTMLElement>(
      '.time-all-day-bars .calendar-view-task',
    )!;
    expect(chip.textContent).toContain('Send invoice');
    expect(chip.style.gridColumn).toBe('4 / 5');
    expect(t.texts('.calendar-view-task-title')).toEqual(['Send invoice']);
    expect(t.errors).toEqual([]);
  });

  it('opens an event from the grid, the all-day row and the month', async () => {
    const t = setup({
      events: [
        event('Review', at(10, 9), at(10, 11)),
        event('Offsite', '2026-12-08', '2026-12-10'),
      ],
    });
    t.view.show();
    await flush();
    const dialog = t.root.querySelector<HTMLElement>(
      '.event-details-backdrop',
    )!;
    const title = () => dialog.querySelector('.dialog-title')?.textContent;
    t.column(TODAY).querySelector<HTMLButtonElement>('.event-open')!.click();
    expect(dialog.hidden).toBe(false);
    expect(title()).toBe('Review');
    t.view.hide();
    expect(dialog.hidden).toBe(true);
    t.view.show();
    await flush();
    t.root
      .querySelector<HTMLButtonElement>('.time-all-day-event .event-open')!
      .click();
    expect(title()).toBe('Offsite');
    dialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    t.view.showRange('month');
    await flush();
    t.root.querySelector<HTMLButtonElement>('.month-day .event-open')!.click();
    expect(dialog.hidden).toBe(false);
  });

  it('opens an all-day search result on its date and drops a pending open on leaving', async () => {
    const trip = event('Trip', '2026-12-21', '2026-12-22');
    const t = setup({ events: [trip] });
    t.view.show();
    t.view.showRange('day');
    t.view.openEvent(trip);
    t.view.hide();
    await flush();
    t.view.show();
    await flush();
    const dialog = t.root.querySelector<HTMLElement>(
      '.event-details-backdrop',
    )!;
    expect(dialog.hidden).toBe(true);
    t.view.openEvent(trip);
    await flush();
    expect(t.call).toHaveBeenCalledWith('calendars.events', {
      from: '2026-12-21',
      to: '2026-12-21',
    });
    expect(dialog.hidden).toBe(false);
  });

  it("opens a notified meeting's details on its week, and says when it is gone", async () => {
    const review = event('Review', at(17, 9), at(17, 10), {
      callUrl: 'https://zoom.us/j/1',
    });
    const t = setup({ events: [review] });
    t.view.show();
    await flush();
    t.view.openEvent({
      calendarId: work.id,
      id: 'Review',
      start: review.start,
    });
    await flush();
    expect(t.call).toHaveBeenCalledWith('calendars.events', {
      from: '2026-12-14',
      to: '2026-12-20',
    });
    const dialog = t.root.querySelector<HTMLElement>(
      '.event-details-backdrop',
    )!;
    expect(dialog.hidden).toBe(false);
    expect(dialog.querySelector('.dialog-title')?.textContent).toBe('Review');
    // Join comes first, so Enter joins.
    expect(document.activeElement?.textContent).toBe('Join');
    dialog.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    t.view.openEvent({ calendarId: work.id, id: 'Gone', start: at(18, 9) });
    await flush();
    expect(dialog.hidden).toBe(true);
    expect(t.notices.map((n) => n.text)).toEqual([
      'That meeting is no longer in your calendars.',
    ]);
  });

  it('turns with the arrows, goes back with T, and switches range with D, W and M', async () => {
    const t = setup();
    t.view.show();
    await flush();
    const week = t.title();
    t.press('ArrowRight');
    expect(t.title()).not.toBe(week);
    expect(t.call).toHaveBeenLastCalledWith('calendars.events', {
      from: '2026-12-14',
      to: '2026-12-20',
    });
    t.press('t');
    expect(t.title()).toBe(week);
    t.press('d');
    expect(t.root.querySelectorAll('.time-day')).toHaveLength(1);
    expect(t.title()).toContain('10');
    t.press('ArrowLeft');
    expect(t.call).toHaveBeenLastCalledWith('calendars.events', {
      from: '2026-12-09',
      to: '2026-12-09',
    });
    t.press('m');
    expect(t.root.querySelectorAll('.month-day')).toHaveLength(35);
    expect(t.stored.get(CALENDAR_RANGE_KEY)).toBe('month');
    // Keys typed in a field are the field's.
    const field = document.createElement('input');
    t.root.append(field);
    t.press('w', {}, field);
    expect(t.root.querySelectorAll('.month-day')).toHaveLength(35);
  });

  it('opens on the range picked last time', async () => {
    const t = setup({ stored: new Map([[CALENDAR_RANGE_KEY, 'day']]) });
    t.view.show();
    await flush();
    expect(t.root.querySelectorAll('.time-day')).toHaveLength(1);
    expect(
      t.root.querySelector('[data-mode="day"]')?.getAttribute('aria-pressed'),
    ).toBe('true');
  });

  it('moves a task to another day with Alt and an arrow, and undoes it', async () => {
    const send = due('Send invoice', TODAY);
    const t = setup({ tasks: [send] });
    t.view.show();
    await flush();
    const open = t.root.querySelector<HTMLElement>('.calendar-view-task-open')!;
    open.focus();
    t.press('ArrowRight', { altKey: true }, open);
    // It shows on Friday at once, with focus still on it.
    expect(
      t.root.querySelector<HTMLElement>(
        '.time-all-day-bars .calendar-view-task',
      )?.style.gridColumn,
    ).toBe('5 / 6');
    expect(document.activeElement?.textContent).toContain('Send invoice');
    await flush();
    expect(t.call).toHaveBeenCalledWith('tasks.setFields', {
      id: send.id,
      dueDate: '2026-12-11',
    });
    expect(t.tasks()[0]?.dueDate).toBe('2026-12-11');
    expect(t.notices[0]?.text).toMatch(
      new RegExp(`^${send.key} is due Friday.*11`),
    );
    t.notices[0]?.action?.run();
    await flush();
    expect(t.call).toHaveBeenLastCalledWith('tasks.setFields', {
      id: send.id,
      dueDate: TODAY,
    });
    expect(t.tasks()[0]?.dueDate).toBe(TODAY);
  });

  it('moves a task dropped on another day', async () => {
    const send = due('Send invoice', TODAY);
    const t = setup({ tasks: [send] });
    t.view.show();
    await flush();
    const open = t.root.querySelector<HTMLElement>('.calendar-view-task-open')!;
    open.dispatchEvent(new Event('dragstart', { bubbles: true }));
    const target = t.column('2026-12-12');
    const over = new Event('dragover', { bubbles: true, cancelable: true });
    target.dispatchEvent(over);
    expect(over.defaultPrevented).toBe(true);
    target.dispatchEvent(
      new Event('drop', { bubbles: true, cancelable: true }),
    );
    await flush();
    expect(t.tasks()[0]?.dueDate).toBe('2026-12-12');
  });

  it('puts a refused move back and says so', async () => {
    const send = due('Send invoice', TODAY);
    const t = setup({ tasks: [send], refuseMoves: true });
    t.view.show();
    await flush();
    const open = t.root.querySelector<HTMLElement>('.calendar-view-task-open')!;
    t.press('ArrowRight', { altKey: true }, open);
    await flush();
    expect(t.errors).toHaveLength(1);
    expect(t.loadTasks).toHaveBeenCalled();
    expect(
      t.root.querySelector<HTMLElement>(
        '.time-all-day-bars .calendar-view-task',
      )?.style.gridColumn,
    ).toBe('4 / 5');
  });

  it('opens a task, and shows only the tasks of the project chosen', async () => {
    const mine = due('Mine', TODAY, { projectId: 'p1' });
    const t = setup({
      tasks: [mine, due('Other', TODAY, { projectId: 'p2' })],
      project: 'p1',
    });
    t.view.show();
    await flush();
    expect(t.texts('.calendar-view-task-title')).toEqual(['Mine']);
    t.root.querySelector<HTMLElement>('.calendar-view-task-open')!.click();
    expect(t.openTask).toHaveBeenCalledWith(mine.id);
  });

  it('folds a busy day of the month and opens it on its own', async () => {
    const t = setup({
      stored: new Map([[CALENDAR_RANGE_KEY, 'month']]),
      events: [8, 9, 10, 11, 12].map((hour) =>
        event(`Meeting ${hour}`, at(10, hour), at(10, hour, 30)),
      ),
    });
    t.view.show();
    await flush();
    const day = t.root.querySelector<HTMLElement>(
      `.month-day[data-day="${TODAY}"]`,
    )!;
    expect(day.querySelectorAll('.calendar-event')).toHaveLength(3);
    const more = day.querySelector<HTMLButtonElement>('.month-more')!;
    expect(more.textContent).toBe('+2 more');
    more.focus();
    more.click();
    expect(t.root.querySelectorAll('.time-day')).toHaveLength(1);
    expect(t.column(TODAY).querySelectorAll('.time-event')).toHaveLength(5);
    // The button went with the month: focus moves to the range shown.
    expect(document.activeElement?.getAttribute('data-mode')).toBe('day');
  });

  it('says when there is no calendar, and when calendars fail to load', async () => {
    const none = setup({ calendars: [] });
    none.view.show();
    await flush();
    expect(none.texts('.empty-state:not([hidden]) .empty-state-text')).toEqual([
      'Add a calendar to see your meetings here beside your tasks.',
    ]);
    none.view.hide();

    const down = setup({ failCalendars: 1 });
    down.view.show();
    await flush();
    const retry = [...down.root.querySelectorAll('button')].find(
      (b) => b.textContent === 'Try again',
    )!;
    expect(retry.closest('.empty-state')?.hasAttribute('hidden')).toBe(false);
    retry.click();
    await flush();
    expect(retry.closest('.empty-state')?.hasAttribute('hidden')).toBe(true);
  });

  it('turns with a task moved by key past the days shown, keeping focus on it', async () => {
    const send = due('Send invoice', TODAY);
    const t = setup({ tasks: [send] });
    t.view.show();
    await flush();
    const week = t.title();
    const open = t.root.querySelector<HTMLElement>('.calendar-view-task-open')!;
    open.focus();
    t.press('ArrowDown', { altKey: true }, open);
    expect(t.title()).not.toBe(week);
    expect(document.activeElement?.textContent).toContain('Send invoice');
    await flush();
    expect(t.tasks()[0]?.dueDate).toBe('2026-12-17');
  });

  it('opens scrolled to now, and again after a month', async () => {
    const height = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      'scrollHeight',
    );
    // 100 px an hour.
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', {
      configurable: true,
      get: () => 2400,
    });
    try {
      const t = setup();
      t.view.show();
      await flush();
      const grid = () => t.root.querySelector<HTMLElement>('.time-scroll')!;
      // 10:30 with an hour above it.
      expect(grid().scrollTop).toBe(950);
      grid().scrollTop = 300;
      t.view.render();
      expect(grid().scrollTop).toBe(300);
      const week = grid();
      t.press('m');
      week.scrollTop = 0;
      t.press('w');
      expect(grid().scrollTop).toBe(950);
      // Another week opens on the morning: 8:00.
      t.press('ArrowRight');
      expect(grid().scrollTop).toBe(700);
    } finally {
      if (height) {
        Object.defineProperty(HTMLElement.prototype, 'scrollHeight', height);
      } else {
        delete (HTMLElement.prototype as { scrollHeight?: number })
          .scrollHeight;
      }
    }
  });

  it('moves the line at now, and on to the next day at midnight', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const clock = { now: NOW };
      const t = setup({ clock });
      t.view.show();
      await flush();
      const line = () => t.root.querySelector<HTMLElement>('.time-now')!;
      const at1030 = line().style.top;
      clock.now = new Date(2026, 11, 10, 11, 0);
      vi.advanceTimersByTime(30_000);
      expect(line().style.top).not.toBe(at1030);
      expect(line().closest('.time-day')).toBe(t.column(TODAY));
      clock.now = new Date(2026, 11, 11, 0, 1);
      vi.advanceTimersByTime(30_000);
      expect(line().closest('.time-day')).toBe(t.column('2026-12-11'));
    } finally {
      vi.useRealTimers();
    }
  });

  it('draws tasks another window or an agent changed', async () => {
    const t = setup();
    t.view.show();
    await flush();
    expect(t.texts('.calendar-view-task-title')).toEqual([]);
    t.setTasks([due('From an agent', TODAY)]);
    t.view.render();
    expect(t.texts('.calendar-view-task-title')).toEqual(['From an agent']);
  });
});
