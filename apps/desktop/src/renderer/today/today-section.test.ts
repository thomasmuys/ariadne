// @vitest-environment happy-dom
import type { Task } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createTodaySection } from './today-section.ts';

const TODAY = '2026-12-11';
let n = 0;
function task(title: string, fields: Partial<Task> = {}): Task {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    key: `T-${n}`,
    title,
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
    today: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...fields,
  };
}
const on = (day: string, position: number) => ({ today: { day, position } });

/** A promise the test settles by hand, as a slow host would. */
function later<T>() {
  let settle!: (value: T) => void;
  let fail!: (error: unknown) => void;
  const promise = new Promise<T>((resolve, reject) => {
    settle = resolve;
    fail = reject;
  });
  return { promise, settle, fail };
}

function setup(tasks: Task[], ready = true) {
  document.body.innerHTML = '';
  const state = { tasks, ready };
  const answers: ReturnType<typeof later<unknown>>[] = [];
  const call = vi.fn<(method: string, params?: unknown) => Promise<unknown>>(
    () => {
      const answer = later<unknown>();
      answers.push(answer);
      return answer.promise;
    },
  );
  const options = {
    api: { call } as never,
    tasks: () => state.tasks,
    ready: () => state.ready,
    today: () => TODAY,
    take: vi.fn((changed: readonly Task[]) => {
      const byId = new Map(changed.map((t) => [t.id, t]));
      state.tasks = state.tasks.map((t) => byId.get(t.id) ?? t);
    }),
    reload: vi.fn(() => Promise.resolve()),
    openTask: vi.fn(),
    openTasks: vi.fn(),
    onError: vi.fn(),
    className: 'home-section',
  };
  const section = createTodaySection(options);
  document.body.append(section.element);
  section.render();
  const titles = (selector = '.today-list[aria-label="Today"]') =>
    [...section.element.querySelectorAll(`${selector} .today-title`)].map(
      (e) => e.textContent,
    );
  const answer = async (value: unknown) => {
    answers.shift()?.settle(value);
    await new Promise((resolve) => setTimeout(resolve));
  };
  return { section, state, call, options, titles, answer, answers };
}

const press = (target: Element, key: string, init: KeyboardEventInit = {}) =>
  target.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, ...init }),
  );

describe('Today section', () => {
  it('says it is loading until the tasks arrive, then what goes here', () => {
    const t = setup([], false);
    expect(t.section.element.textContent).toContain('Loading…');
    t.state.ready = true;
    t.section.render();
    expect(t.section.element.textContent).toContain(
      'Nothing planned for today',
    );
    t.section.element
      .querySelector<HTMLButtonElement>('.empty-state button')!
      .click();
    expect(t.options.openTasks).toHaveBeenCalled();
  });

  it('lists the chosen tasks in order, done ones ticked, then From yesterday', () => {
    const t = setup([
      task('Not chosen'),
      task('Second', on(TODAY, 1)),
      task('First', { ...on(TODAY, 0), dueDate: '2026-12-12' }),
      task('Finished', { ...on(TODAY, 2), status: 'done' }),
      task('Left over', on('2026-12-10', 0)),
    ]);
    expect(t.titles()).toEqual(['First', 'Second', 'Finished']);
    expect(t.titles('.today-yesterday')).toEqual(['Left over']);
    const rows = t.section.element.querySelectorAll<HTMLElement>('.today-item');
    expect(rows[0]!.querySelector('.today-due')!.textContent).toMatch(
      /^Due \S/,
    );
    expect(rows[0]!.textContent).not.toContain('2026-12-12');
    expect(rows[2]!.dataset.done).toBe('true');
    expect(rows[2]!.querySelector('input')!.getAttribute('aria-label')).toBe(
      'Reopen T-4',
    );
    rows[0]!.querySelector<HTMLButtonElement>('.today-open')!.click();
    expect(t.options.openTask).toHaveBeenCalledWith(t.state.tasks[2]!.id);
  });

  it('moves a task with Alt+arrows at once, and keeps it there when the host agrees', async () => {
    const [a, b] = [task('A', on(TODAY, 0)), task('B', on(TODAY, 1))];
    const t = setup([a, b]);
    const open = t.section.element.querySelector<HTMLElement>(
      `[data-focus-key="today:${a.id}"]`,
    )!;
    open.focus();
    press(open, 'ArrowDown', { altKey: true });
    expect(t.titles()).toEqual(['B', 'A']);
    expect(document.activeElement?.textContent).toContain('A');
    expect(t.call).toHaveBeenCalledWith('tasks.planToday', {
      ids: [a.id],
      day: TODAY,
      index: 1,
    });
    // A list loaded meanwhile still has the old order.
    t.section.render();
    expect(t.titles()).toEqual(['B', 'A']);
    await t.answer({
      changed: [
        { ...a, today: { day: TODAY, position: 1 } },
        { ...b, today: { day: TODAY, position: 0 } },
      ],
    });
    expect(t.options.take).toHaveBeenCalled();
    expect(t.titles()).toEqual(['B', 'A']);
  });

  it('puts the order back and says so when a move fails', async () => {
    const t = setup([task('A', on(TODAY, 0)), task('B', on(TODAY, 1))]);
    const open = t.section.element.querySelector<HTMLElement>('.today-open')!;
    press(open, 'ArrowDown', { altKey: true });
    expect(t.titles()).toEqual(['B', 'A']);
    t.answers.shift()?.fail(new Error('Host gone'));
    await new Promise((resolve) => setTimeout(resolve));
    expect(t.titles()).toEqual(['A', 'B']);
    expect(t.options.onError).toHaveBeenCalled();
  });

  it('takes a task out at once, moves focus to the next row, and offers Undo', async () => {
    const [a, b] = [task('A', on(TODAY, 0)), task('B', on(TODAY, 1))];
    const t = setup([a, b]);
    const open = t.section.element.querySelector<HTMLElement>('.today-open')!;
    open.focus();
    press(open, 'Delete');
    expect(t.titles()).toEqual(['B']);
    expect(document.activeElement?.textContent).toContain('B');
    expect(t.call).toHaveBeenCalledWith('tasks.changeMany', {
      ids: [a.id],
      change: { field: 'today', on: false, day: TODAY },
    });
    await t.answer({ changed: [{ ...a, today: null }], undo: 'u-1' });
    const undo = t.section.element.querySelector('.today-undo')!;
    expect(undo.textContent).toContain('Removed the task from Today.');
    press(document.activeElement!, 'z', { ctrlKey: true });
    expect(t.call).toHaveBeenLastCalledWith('tasks.undoMany', { undo: 'u-1' });
    await t.answer({});
    expect(t.options.reload).toHaveBeenCalled();
    expect((undo as HTMLElement).hidden).toBe(true);
  });

  it('keeps or clears everything from yesterday in one click, then focuses Undo', async () => {
    const left = [
      task('Monday', on('2026-12-07', 0)),
      task('Yesterday', on('2026-12-10', 0)),
    ];
    const t = setup(left);
    const clear = [
      ...t.section.element.querySelectorAll<HTMLButtonElement>(
        '.today-yesterday-head button',
      ),
    ].find((b) => b.textContent === 'Clear')!;
    clear.focus();
    clear.click();
    expect(t.section.element.querySelector('.today-yesterday')).toBeNull();
    expect(t.call).toHaveBeenCalledWith('tasks.changeMany', {
      ids: left.map((x) => x.id),
      change: { field: 'today', on: false, day: TODAY },
    });
    await t.answer({
      changed: left.map((x) => ({ ...x, today: null })),
      undo: 'u-2',
    });
    expect(document.activeElement?.textContent).toBe('Undo');
    expect(
      t.section.element.querySelector('.today-undo')!.textContent,
    ).toContain('Removed 2 tasks from Today.');
  });

  it('keeps one task from yesterday for today', async () => {
    const left = task('Left over', on('2026-12-10', 3));
    const t = setup([left]);
    t.section.element
      .querySelector<HTMLButtonElement>(
        `[aria-label="Keep ${left.key} for today"]`,
      )!
      .click();
    expect(t.titles()).toEqual(['Left over']);
    expect(t.call).toHaveBeenCalledWith('tasks.changeMany', {
      ids: [left.id],
      change: { field: 'today', on: true, day: TODAY },
    });
  });

  it('finishes a task from its box, at the end of Done', () => {
    const done = task('Done before', { status: 'done' });
    const a = task('A', on(TODAY, 0));
    const t = setup([done, a]);
    const box =
      t.section.element.querySelector<HTMLInputElement>('.today-item input')!;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    expect(t.call).toHaveBeenCalledWith('tasks.move', {
      id: a.id,
      status: 'done',
      index: 1,
      subtasks: 'open',
    });
    expect(
      t.section.element.querySelector<HTMLElement>('.today-item')!.dataset.done,
    ).toBe('true');
  });

  it('moves focus on when a task from yesterday is finished and leaves', () => {
    const a = task('Old A', on('2026-12-10', 0));
    const b = task('Old B', on('2026-12-10', 1));
    const t = setup([a, b]);
    const box = t.section.element.querySelector<HTMLInputElement>(
      '.today-yesterday input',
    )!;
    box.focus();
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    expect(t.titles('.today-yesterday')).toEqual(['Old B']);
    expect(document.activeElement?.textContent).toContain('Old B');
  });
});
