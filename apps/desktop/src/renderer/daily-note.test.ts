// @vitest-environment happy-dom
import type { DailyNote, Task } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import {
  createDailyPanel,
  dailyTitle,
  dayTasks,
  firstEmptyLine,
  localDay,
  neighbours,
} from './daily-note.ts';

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
  createdAt: '2026-12-01T00:00:00.000Z',
  updatedAt: '2026-12-01T00:00:00.000Z',
  ...fields,
});

const note = (date: string, n: number): DailyNote => ({
  date,
  pageId: `00000000-0000-4000-8000-1000000000${String(n).padStart(2, '0')}`,
});

describe('daily note helpers', () => {
  it('names days in the local calendar', () => {
    expect(localDay(new Date(2026, 0, 5, 23, 59))).toBe('2026-01-05');
    expect(localDay(new Date(2026, 11, 31, 0, 0))).toBe('2026-12-31');
    expect(dailyTitle('2026-12-09')).toBe('Wednesday 9 December 2026');
  });

  it('finds the nearest notes either side, in any order', () => {
    const notes = [
      note('2026-12-01', 1),
      note('2026-12-09', 3),
      note('2026-12-05', 2),
    ];
    expect(neighbours(notes, '2026-12-05')).toEqual({
      previous: notes[0],
      next: notes[1],
    });
    expect(neighbours(notes, '2026-12-01')).toEqual({
      previous: undefined,
      next: notes[2],
    });
    // A day without a note still finds the ones around it.
    expect(neighbours(notes, '2026-12-07').previous).toBe(notes[2]);
  });

  it('lists tasks due and finished that day, and overdue ones only today', () => {
    const doneAt = new Date(2026, 11, 9, 10).toISOString();
    const yesterday = new Date(2026, 11, 8, 23, 30).toISOString();
    const tasks = [
      task(1, { dueDate: '2026-12-09' }),
      task(2, { dueDate: '2026-12-09', status: 'done', doneAt }),
      task(3, { dueDate: '2026-12-02' }),
      task(4, { dueDate: '2026-12-01', status: 'doing' }),
      task(5, { status: 'done', doneAt: yesterday }),
      task(6, { dueDate: '2026-12-10' }),
      task(7, { status: 'done', doneAt: null }),
    ];
    const today = dayTasks(tasks, '2026-12-09', '2026-12-09');
    expect(today.due.map((t) => t.key)).toEqual(['T-1']);
    expect(today.overdue.map((t) => t.key)).toEqual(['T-4', 'T-3']);
    expect(today.done.map((t) => t.key)).toEqual(['T-2']);

    const before = dayTasks(tasks, '2026-12-08', '2026-12-09');
    expect(before).toEqual({ overdue: [], due: [], done: [tasks[4]] });
  });
});

describe('firstEmptyLine', () => {
  type Node = { isTextblock: boolean; content: { size: number }; at: number };
  const doc = (nodes: Node[]) => ({
    descendants(f: (node: Node, pos: number) => boolean | void) {
      for (const node of nodes) if (f(node, node.at) === false) break;
    },
  });
  const block = (at: number, size: number): Node => ({
    isTextblock: true,
    content: { size },
    at,
  });

  it('finds the first empty line, else the end', () => {
    expect(firstEmptyLine(doc([block(0, 4), block(6, 0), block(8, 0)]))).toBe(
      7,
    );
    expect(firstEmptyLine(doc([block(0, 4)]))).toBe('end');
  });
});

describe('daily panel', () => {
  function setup() {
    document.body.innerHTML = '<section id="daily" hidden></section>';
    const root = document.querySelector<HTMLElement>('#daily')!;
    const openTask = vi.fn();
    const goTo = vi.fn();
    const openToday = vi.fn();
    const openTasks = vi.fn();
    const panel = createDailyPanel({
      root,
      openTask,
      goTo,
      openToday,
      openTasks,
    });
    const button = (name: string) =>
      root.querySelector<HTMLButtonElement>(`.daily-${name}`)!;
    const headings = () =>
      [...root.querySelectorAll('h2')].map((h) => h.textContent);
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
