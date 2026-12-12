// @vitest-environment happy-dom
import type {
  Calendar,
  CalendarEvent,
  Project,
  Task,
} from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { NoticeAction } from '../notice.ts';
import { withChanged } from '../tasks/task-moves.ts';
import { task } from '../tasks/tasks-test-setup.ts';
import { createUpcomingView, type UpcomingView } from './upcoming-view.ts';

// Friday 11 December 2026, 10:30 local time.
const NOW = new Date(2026, 11, 11, 10, 30);
const at = (day: number, hour: number, minute = 0) =>
  new Date(2026, 11, day, hour, minute).toISOString();

const work: Calendar = {
  id: '00000000-0000-4000-b000-000000000001',
  name: 'Work',
  site: 'outlook.office365.com',
  hasLink: true,
  color: 'blue',
  shown: true,
  syncedAt: '2026-12-11T08:00:00.000Z',
  problem: null,
};

const event = (title: string, start: string, end: string): CalendarEvent => ({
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
});

const game: Project = {
  id: '00000000-0000-4000-a000-000000000001',
  name: 'Game',
  icon: '',
  folders: [],
  position: 0,
  archivedAt: null,
} as unknown as Project;

const due = (
  title: string,
  day: string | null,
  fields: Partial<Task> = {},
) => ({ ...task(title, 'todo', 0), dueDate: day, ...fields });

const flush = async () => {
  for (let i = 0; i < 4; i++) await new Promise((r) => setTimeout(r, 0));
};
const made: UpcomingView[] = [];

function setup({
  tasks = [] as Task[],
  calendars = [work] as Calendar[],
  events = [] as CalendarEvent[],
  project = undefined as string | undefined,
  ready = true,
  failCalendars = 0,
} = {}) {
  const errors: unknown[] = [];
  const notices: { text: string; action?: NoticeAction }[] = [];
  let list = tasks;
  let tasksReady = ready;
  let shownProject = project;
  const clock = { now: NOW };
  const call = vi.fn((method: string, params?: unknown) => {
    if (method === 'calendars.list') {
      if (failCalendars-- > 0) return Promise.reject(new Error('offline'));
      return Promise.resolve(calendars);
    }
    if (method === 'calendars.events') return Promise.resolve(events);
    if (method === 'calendars.event') {
      const found = events[0];
      return Promise.resolve(
        found && { ...found, description: 'Notes', organizer: '' },
      );
    }
    if (method === 'tasks.create') {
      const { title, dueDate, projectId } = params as {
        title: string;
        dueDate: string;
        projectId: string | null;
      };
      return Promise.resolve(due(title, dueDate, { projectId }));
    }
    if (method === 'tasks.changeMany') {
      const { ids, change } = params as {
        ids: string[];
        change: { on: boolean; day: string };
      };
      const changed = list
        .filter((t) => ids.includes(t.id))
        .map((t) => ({
          ...t,
          today: change.on ? { day: change.day, position: 0 } : null,
        }));
      return Promise.resolve({ changed, undo: 'restore' });
    }
    if (method === 'tasks.undoMany') return Promise.resolve();
    if (method === 'tasks.setFields') {
      const { id, dueDate } = params as { id: string; dueDate: string };
      return Promise.resolve({ ...list.find((t) => t.id === id)!, dueDate });
    }
    if (method === 'tasks.move') {
      const { id, status } = params as { id: string; status: Task['status'] };
      return Promise.resolve([{ ...list.find((t) => t.id === id)!, status }]);
    }
    return Promise.reject(new Error(`Unexpected ${method}`));
  });
  const root = document.createElement('section');
  document.body.replaceChildren(root);
  const openTask = vi.fn();
  const addCalendar = vi.fn();
  const take = (changed: readonly Task[]) => {
    list = withChanged(list, changed);
  };
  const view = createUpcomingView({
    root,
    api: { call, onHostEvent: () => () => {} } as never,
    tasks: () => list,
    tasksReady: () => tasksReady,
    project: () => shownProject,
    projects: () => [game],
    openTask,
    openPage: () => {},
    takeTasks: (changed) => {
      take(changed);
      view.render();
    },
    loadTasks: () => Promise.resolve(),
    addCalendar,
    showNotice: (text, action) =>
      notices.push({ text, ...(action ? { action } : {}) }),
    onError: (error) => errors.push(error),
    now: () => clock.now,
  });
  made.push(view);
  const texts = (selector: string) =>
    [...root.querySelectorAll(selector)].map((e) => e.textContent);
  const row = (title: string) =>
    [...root.querySelectorAll<HTMLElement>('.upcoming-task')].find((r) =>
      r.textContent?.includes(title),
    )!;
  return {
    view,
    root,
    call,
    errors,
    notices,
    clock,
    openTask,
    addCalendar,
    texts,
    row,
    tasks: () => list,
    setReady: (value: boolean) => (tasksReady = value),
    setProject: (value: string | undefined) => (shownProject = value),
    setTasks: (next: Task[]) => (list = next),
  };
}

afterEach(() => {
  for (const view of made.splice(0)) view.hide();
  document.body.replaceChildren();
});

function press(target: Element, key: string, extra: KeyboardEventInit = {}) {
  target.dispatchEvent(
    new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
      ...extra,
    }),
  );
}

describe('Upcoming view', () => {
  it('adds to the chosen day and project, even through a refresh', async () => {
    const page = setup({ project: game.id });
    page.view.show();
    await flush();
    const buttons =
      page.root.querySelectorAll<HTMLButtonElement>('.upcoming-add');
    expect(buttons).toHaveLength(7);
    buttons[1]!.click();
    const field = page.root.querySelector('input')!;
    expect(document.activeElement).toBe(field);
    field.value = '  Demo  ';
    page.setTasks([due('Other', '2026-12-11', { projectId: game.id })]);
    page.view.render();
    expect(document.activeElement).toBe(field);
    press(field, 'Enter');
    press(field, 'Enter');
    await flush();
    expect(
      page.call.mock.calls.filter(([name]) => name === 'tasks.create'),
    ).toEqual([
      [
        'tasks.create',
        { title: 'Demo', dueDate: '2026-12-12', projectId: game.id },
      ],
    ]);
    expect(page.row('Demo').dataset.dropDay).toBe('2026-12-12');
    expect(document.activeElement).toBe(
      page.root.querySelectorAll('.upcoming-add')[1],
    );
  });

  it('ignores blank titles, keeps failed drafts for retry', async () => {
    const page = setup();
    page.view.show();
    await flush();
    const add = page.root.querySelector<HTMLButtonElement>('.upcoming-add')!;
    add.click();
    const field = page.root.querySelector('input')!;
    field.value = ' ';
    press(field, 'Enter');
    expect(page.call).not.toHaveBeenCalledWith(
      'tasks.create',
      expect.anything(),
    );
    page.call.mockRejectedValueOnce(new Error('Offline'));
    field.value = 'Try again';
    press(field, 'Enter');
    await flush();
    expect(page.root.textContent).toContain('Offline');
    expect(field.value).toBe('Try again');
    press(field, 'Enter');
    await flush();
    expect(page.row('Try again').dataset.dropDay).toBe('2026-12-11');
    expect(page.tasks()[0]?.projectId).toBeNull();
  });

  it('cancels a draft with Escape and returns to the day', async () => {
    const page = setup();
    page.view.show();
    await flush();
    const add = page.root.querySelector<HTMLButtonElement>('.upcoming-add')!;
    add.click();
    const field = page.root.querySelector('input')!;
    field.value = 'Draft';
    press(field, 'Escape');
    expect(document.activeElement).toBe(add);
    expect(page.tasks()).toEqual([]);
  });

  it('plans with the row menu and Ctrl+T without changing the due date', async () => {
    const page = setup({ tasks: [due('Demo', '2027-01-06')] });
    page.view.show();
    await flush();
    const row = page.row('Demo');
    const more = row.querySelector<HTMLButtonElement>('.upcoming-more')!;
    more.click();
    page.setTasks([...page.tasks(), due('New task', '2026-12-11')]);
    page.view.render();
    expect(document.activeElement?.textContent).toContain('Add to Today');
    press(document.activeElement!, 'Enter');
    await flush();
    expect(page.tasks()[0]?.today?.day).toBe('2026-12-11');
    expect(page.row('New task')).toBeDefined();
    expect(document.activeElement).toBe(
      page.row('Demo').querySelector('.upcoming-more'),
    );
    const open = page
      .row('Demo')
      .querySelector<HTMLButtonElement>('.upcoming-open')!;
    open.focus();
    press(open, 't', { ctrlKey: true });
    await flush();
    expect(page.tasks()[0]?.today).toBeNull();
    press(open, 't', { ctrlKey: true });
    await flush();
    expect(page.tasks()[0]?.today?.day).toBe('2026-12-11');
    expect(page.tasks()[0]?.dueDate).toBe('2027-01-06');
    page.notices.at(-1)!.action!.run();
    expect(page.call).toHaveBeenLastCalledWith('tasks.undoMany', {
      undo: 'restore',
    });
  });

  it('lists overdue tasks, the next seven days with events and tasks, then later by week', async () => {
    const page = setup({
      tasks: [
        due('Invoice', '2026-12-09'),
        due('Demo build', '2026-12-12'),
        due('Trailer', '2027-01-06'),
        due('Someday', null),
      ],
      events: [event('Standup', at(11, 9, 30), at(11, 10))],
    });
    page.view.show();
    await flush();
    const heads = page.texts('.upcoming-head > :first-child > :first-child');
    expect(heads.slice(0, 3)).toEqual(['Overdue', 'Today', 'Tomorrow']);
    expect(heads).toContain('Monday');
    expect(heads).toContain('Later');
    expect(heads).toHaveLength(1 + 7 + 2);
    const rows = [...page.root.querySelectorAll('.upcoming-row')].map(
      (row) => row.textContent,
    );
    expect(rows.some((text) => text?.includes('Standup'))).toBe(true);
    expect(page.texts('.upcoming-task-title')).toEqual([
      'Invoice',
      'Demo build',
      'Trailer',
    ]);
    // Tomorrow's task sits under Tomorrow; overdue and later ones say when.
    expect(page.row('Demo build').dataset.part).toBe('day');
    expect(
      page.row('Invoice').querySelector('.upcoming-due')?.textContent,
    ).toMatch(/^Due (9 Dec|Dec 9)$/);
    expect(page.texts('.upcoming-empty')).toHaveLength(5);
  });

  it("shows the project's tasks, with names under All projects", async () => {
    const page = setup({
      tasks: [
        due('Level 2', '2026-12-12', { projectId: game.id }),
        due('Taxes', '2026-12-12'),
      ],
    });
    page.view.show();
    await flush();
    expect(page.texts('.upcoming-project')).toEqual(['Game']);
    page.setProject(game.id);
    page.view.render();
    expect(page.texts('.upcoming-task-title')).toEqual(['Level 2']);
    expect(page.texts('.upcoming-project')).toEqual([]);
  });

  it('ticks a task off in place, and keeps an overdue one until left', async () => {
    const page = setup({
      tasks: [due('Invoice', '2026-12-09'), due('Demo', '2026-12-12')],
    });
    page.view.show();
    await flush();
    page
      .row('Invoice')
      .querySelector<HTMLButtonElement>('.task-status-toggle')!
      .click();
    await flush();
    expect(page.call).toHaveBeenCalledWith('tasks.move', {
      id: page.tasks()[0]!.id,
      status: 'done',
      index: 0,
      subtasks: 'open',
    });
    expect(page.row('Invoice').dataset.done).toBe('true');
    page.view.hide();
    page.view.show();
    await flush();
    expect(page.texts('.upcoming-task-title')).toEqual(['Demo']);
  });

  it('moves a task a day later with Alt+Right, and offers Undo', async () => {
    const page = setup({ tasks: [due('Demo', '2026-12-12')] });
    page.view.show();
    await flush();
    const open = page.row('Demo').querySelector<HTMLElement>('.upcoming-open')!;
    open.focus();
    open.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowRight',
        altKey: true,
        bubbles: true,
      }),
    );
    await flush();
    const id = page.tasks()[0]!.id;
    expect(page.call).toHaveBeenCalledWith('tasks.setFields', {
      id,
      dueDate: '2026-12-13',
    });
    expect(page.row('Demo').closest('li')?.dataset.dropDay).toBe('2026-12-13');
    // Focus follows the task to its new day.
    expect(document.activeElement?.closest('.upcoming-task')).toBe(
      page.row('Demo'),
    );
    page.notices.at(-1)!.action!.run();
    await flush();
    expect(page.call).toHaveBeenLastCalledWith('tasks.setFields', {
      id,
      dueDate: '2026-12-12',
    });
  });

  it('moves a task dropped on another day there', async () => {
    const page = setup({ tasks: [due('Demo', '2026-12-12')] });
    page.view.show();
    await flush();
    const dragged = page.row('Demo');
    dragged.dispatchEvent(new Event('dragstart', { bubbles: true }));
    const monday = [
      ...page.root.querySelectorAll<HTMLElement>('.upcoming-head'),
    ].find((head) => head.dataset.dropDay === '2026-12-14')!;
    monday.dispatchEvent(
      new Event('dragover', { bubbles: true, cancelable: true }),
    );
    expect(monday.classList.contains('drop-target')).toBe(true);
    monday.dispatchEvent(
      new Event('drop', { bubbles: true, cancelable: true }),
    );
    await flush();
    expect(page.call).toHaveBeenCalledWith('tasks.setFields', {
      id: page.tasks()[0]!.id,
      dueDate: '2026-12-14',
    });
  });

  it('moves between tasks with Up and Down', async () => {
    const page = setup({
      tasks: [due('First', '2026-12-11'), due('Second', '2026-12-15')],
    });
    page.view.show();
    await flush();
    const first = page
      .row('First')
      .querySelector<HTMLElement>('.upcoming-open')!;
    first.focus();
    first.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }),
    );
    expect(document.activeElement?.textContent).toContain('Second');
  });

  it('moves on to events with Up and Down, and opens one', async () => {
    const page = setup({
      tasks: [due('First', '2026-12-11')],
      events: [
        event('Sync', '2026-12-11T15:00:00.000Z', '2026-12-11T16:00:00.000Z'),
      ],
    });
    page.view.show();
    await flush();
    const first = page
      .row('First')
      .querySelector<HTMLElement>('.upcoming-open')!;
    first.focus();
    // Events come before the day's tasks.
    first.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }),
    );
    const sync = document.activeElement as HTMLButtonElement;
    expect(sync.classList.contains('event-open')).toBe(true);
    sync.click();
    const dialog = page.root.querySelector<HTMLElement>(
      '.event-details-backdrop',
    )!;
    expect(dialog.hidden).toBe(false);
    expect(dialog.querySelector('.dialog-title')?.textContent).toBe('Sync');
    page.view.hide();
    expect(dialog.hidden).toBe(true);
  });

  it('says it is loading, then that nothing is due', async () => {
    const page = setup({ ready: false, calendars: [] });
    page.view.show();
    await flush();
    expect(page.root.querySelector('.hint')?.textContent).toBe('Loading…');
    page.setReady(true);
    page.view.render();
    await flush();
    expect(page.root.querySelector<HTMLElement>('.hint')?.hidden).toBe(true);
    expect(page.texts('.empty-state:not([hidden]) .empty-state-text')).toEqual([
      'Add a calendar to see your meetings here beside your tasks.',
      'Nothing is due in the next seven days. Use + beside a day to add a task.',
    ]);
    page.root
      .querySelector<HTMLButtonElement>('.empty-state:not([hidden]) button')!
      .click();
    expect(page.addCalendar).toHaveBeenCalled();
  });

  it('offers to try again when calendars fail to load', async () => {
    const page = setup({
      failCalendars: 1,
      events: [event('Standup', at(11, 9), at(11, 10))],
    });
    page.view.show();
    await flush();
    expect(page.texts('.empty-state:not([hidden]) .empty-state-text')).toEqual([
      'Your calendars could not be loaded.',
      'Nothing is due in the next seven days. Use + beside a day to add a task.',
    ]);
    page.root
      .querySelector<HTMLButtonElement>('.empty-state:not([hidden]) button')!
      .click();
    await flush();
    expect(page.texts('.calendar-event-title')).toEqual(['Standup']);
  });

  it('moves on to the next day after midnight', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    try {
      const page = setup({ tasks: [due('Demo', '2026-12-12')] });
      page.view.show();
      await flush();
      expect(page.row('Demo').dataset.part).toBe('day');
      page.clock.now = new Date(2026, 11, 12, 0, 1);
      vi.advanceTimersByTime(60_000);
      const heads = page.texts('.upcoming-head > :first-child > :first-child');
      expect(heads[0]).toBe('Today');
      expect(page.row('Demo').closest('li')?.dataset.dropDay).toBe(
        '2026-12-12',
      );
      expect(
        [...page.root.querySelectorAll<HTMLElement>('.upcoming-head')][0]
          ?.dataset.dropDay,
      ).toBe('2026-12-12');
    } finally {
      vi.useRealTimers();
    }
  });

  it('redraws when tasks change elsewhere', async () => {
    const page = setup({ tasks: [due('Demo', '2026-12-12')] });
    page.view.show();
    await flush();
    page.setTasks([...page.tasks(), due('From an agent', '2026-12-13')]);
    page.view.dataChanged!();
    expect(page.texts('.upcoming-task-title')).toEqual([
      'Demo',
      'From an agent',
    ]);
  });

  it('starts the first later week after the seven days, and takes drops there', async () => {
    const page = setup({
      tasks: [due('Weekend', '2026-12-19'), due('Demo', '2026-12-12')],
    });
    page.view.show();
    await flush();
    const week = [
      ...page.root.querySelectorAll<HTMLElement>('.upcoming-head'),
    ].find((head) => head.dataset.level === '3')!;
    expect(week.dataset.dropDay).toBe('2026-12-18');
    page.row('Demo').dispatchEvent(new Event('dragstart', { bubbles: true }));
    week.dispatchEvent(
      new Event('dragover', { bubbles: true, cancelable: true }),
    );
    week.dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }));
    await flush();
    expect(page.call).toHaveBeenCalledWith('tasks.setFields', {
      id: page.tasks()[1]!.id,
      dueDate: '2026-12-18',
    });
  });

  it('keeps focus on a task moved a week on, into Later', async () => {
    const page = setup({ tasks: [due('Demo', '2026-12-12')] });
    page.view.show();
    await flush();
    const open = page.row('Demo').querySelector<HTMLElement>('.upcoming-open')!;
    open.focus();
    open.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowDown',
        altKey: true,
        bubbles: true,
      }),
    );
    await flush();
    expect(page.row('Demo').dataset.part).toBe('later');
    expect(document.activeElement?.closest('.upcoming-task')).toBe(
      page.row('Demo'),
    );
  });
});
