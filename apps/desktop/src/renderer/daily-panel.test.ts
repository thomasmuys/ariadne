// @vitest-environment happy-dom
import type { Calendar, DailyNote, Task } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { localDay } from './daily-note.ts';
import { createDailyPanel } from './daily-panel.ts';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

const task = (n: number, fields: Partial<Task> = {}): Task => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  key: `T-${n}`,
  title: `Task ${n}`,
  status: 'todo',
  position: n,
  priority: 'none',
  dueDate: null,
  labels: [],
  kind: 'task',
  parentId: null,
  doneAt: null,
  projectId: null,
  sprintId: null,
  fieldValues: {},
  blockedBy: [],
  repeat: null,
  remindAt: null,
  fromRun: null,
  today: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...fields,
});

const note = (date: string, n: number): DailyNote => ({
  date,
  pageId: `00000000-0000-4000-8000-1000000000${String(n).padStart(2, '0')}`,
});

describe('daily panel', () => {
  /** What `calendars.list` answers. */
  let calendars: Calendar[] = [];

  function setup() {
    document.body.innerHTML = '<section id="daily" hidden></section>';
    const root = document.querySelector<HTMLElement>('#daily')!;
    const openTask = vi.fn();
    const goTo = vi.fn();
    const openToday = vi.fn();
    const openTasks = vi.fn();
    const today = {
      element: document.createElement('section'),
      render: vi.fn(),
    };
    const panel = createDailyPanel({
      root,
      api: {
        call: (method: string) =>
          Promise.resolve(method === 'calendars.list' ? calendars : []),
        onHostEvent: () => () => undefined,
      } as never,
      openTask,
      openPage: vi.fn(),
      goTo,
      openToday,
      openTasks,
      today,
      onError: (error) => {
        throw error;
      },
    });
    const button = (name: string) =>
      root.querySelector<HTMLButtonElement>(`.daily-${name}`)!;
    const headings = () =>
      [...root.querySelectorAll('.daily-tasks h2')].map((h) => h.textContent);
    return {
      root,
      panel,
      openTask,
      goTo,
      openToday,
      openTasks,
      button,
      headings,
    };
  }

  const notes = [note('2026-12-07', 1), note('2026-12-09', 2)];

  it("shows today's tasks and opens them", () => {
    const { root, panel, openTask, headings } = setup();
    const due = task(1, { dueDate: '2026-12-09', title: 'Ship it' });
    panel.show({
      day: '2026-12-09',
      today: '2026-12-09',
      notes,
      tasks: [due, task(2, { dueDate: '2026-12-01' })],
      tasksReady: true,
    });
    expect(root.hidden).toBe(false);
    expect(headings()).toEqual(['Due today', 'Overdue']);
    expect(root.querySelector('.daily-overdue')?.textContent).toContain(
      'due 2026-12-01',
    );
    const ship = [...root.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('Ship it'),
    )!;
    ship.click();
    expect(openTask).toHaveBeenCalledWith(due.id);
  });

  it("shows today's agenda on today's note only, and none without calendars", async () => {
    const today = localDay();
    const { root, panel } = setup();
    const agenda = () => root.querySelector<HTMLElement>('.daily-agenda')!;
    const state = { notes, tasks: [], tasksReady: true };
    panel.show({ ...state, day: today, today });
    await flush();
    expect(agenda().hidden).toBe(true);

    calendars = [
      {
        id: '00000000-0000-4000-b000-000000000001',
        name: 'Work',
        site: 'example.com',
        hasLink: true,
        color: 'blue',
        shown: true,
        syncedAt: null,
        problem: null,
      },
    ];
    const withCalendar = setup();
    const shown = () =>
      withCalendar.root.querySelector<HTMLElement>('.daily-agenda')!;
    withCalendar.panel.show({ ...state, day: today, today });
    await flush();
    await flush();
    expect(shown().hidden).toBe(false);
    expect(shown().textContent).toContain('Nothing on your calendars today.');
    withCalendar.panel.show({ ...state, day: '2026-01-01', today });
    expect(shown().hidden).toBe(true);
    withCalendar.panel.hide();
    calendars = [];
  });

  it('shows an empty state on a day without tasks, once they load', () => {
    const { root, panel, headings, openTasks } = setup();
    const state = {
      day: '2026-12-09',
      today: '2026-12-09',
      notes,
      tasks: [] as Task[],
    };
    panel.show({ ...state, tasksReady: false });
    expect(root.textContent).toContain('Loading tasks…');
    panel.show({ ...state, tasksReady: true });
    expect(headings()).toEqual([]);
    expect(root.querySelector('.empty-state p')?.textContent).toBe(
      'Nothing due today. Tasks due today, and the ones you finish, show up here.',
    );
    root.querySelector<HTMLButtonElement>('.empty-state button')!.click();
    expect(openTasks).toHaveBeenCalled();
    // Gone as soon as a task is due.
    panel.show({
      ...state,
      tasks: [task(1, { dueDate: '2026-12-09' })],
      tasksReady: true,
    });
    expect(root.querySelector('.empty-state')).toBeNull();
    expect(headings()).toEqual(['Due today']);
  });

  it('says only what happened on an older day without tasks', () => {
    const { root, panel } = setup();
    panel.show({
      day: '2026-12-07',
      today: '2026-12-09',
      notes,
      tasks: [],
      tasksReady: true,
    });
    expect(root.querySelector('.empty-state')?.textContent).toBe(
      'No tasks were due or finished on this day.',
    );
  });

  it('moves between notes and back to today', () => {
    const { panel, goTo, openToday, button, headings } = setup();
    panel.show({
      day: '2026-12-09',
      today: '2026-12-09',
      notes,
      tasks: [],
      tasksReady: true,
    });
    expect(button('next').disabled).toBe(true);
    button('previous').click();
    expect(goTo).toHaveBeenCalledWith(notes[0]);

    panel.show({
      day: '2026-12-07',
      today: '2026-12-09',
      notes,
      tasks: [],
      tasksReady: true,
    });
    expect(headings()).toEqual([]);
    expect(button('previous').disabled).toBe(true);
    button('next').click();
    expect(goTo).toHaveBeenLastCalledWith(notes[1]);
    button('today').click();
    expect(openToday).toHaveBeenCalled();
  });

  it('keeps focus on a task when the lists redraw', () => {
    const { root, panel } = setup();
    const tasks = [
      task(1, { dueDate: '2026-12-09' }),
      task(2, { dueDate: '2026-12-09' }),
    ];
    const show = (list: Task[]) =>
      panel.show({
        day: '2026-12-09',
        today: '2026-12-09',
        notes,
        tasks: list,
        tasksReady: true,
      });
    show(tasks);
    root
      .querySelector<HTMLElement>(`[data-task-id="${tasks[1]!.id}"]`)!
      .focus();
    show([...tasks, task(3, { dueDate: '2026-12-09' })]);
    expect((document.activeElement as HTMLElement).dataset.taskId).toBe(
      tasks[1]!.id,
    );
  });

  it('holds redraws while a pointer is down, and skips ones that change nothing', async () => {
    const { root, panel } = setup();
    const first = task(1, { dueDate: '2026-12-09' });
    const show = (list: Task[]) =>
      panel.show({
        day: '2026-12-09',
        today: '2026-12-09',
        notes,
        tasks: list,
        tasksReady: true,
      });
    show([first]);
    const button = root.querySelector('[data-task-id]')!;
    show([{ ...first, updatedAt: '2026-12-09T10:00:00.000Z' }]);
    expect(root.querySelector('[data-task-id]')).toBe(button);

    button.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    show([first, task(2, { dueDate: '2026-12-09' })]);
    expect(root.querySelectorAll('[data-task-id]')).toHaveLength(1);
    document.dispatchEvent(new Event('pointerup'));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(root.querySelectorAll('[data-task-id]')).toHaveLength(2);
  });
});
