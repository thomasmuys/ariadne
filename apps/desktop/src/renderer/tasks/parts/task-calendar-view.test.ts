// @vitest-environment happy-dom
import type { Task } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { CALENDAR_KEY } from '../task-calendar.ts';
import { LAYOUT_KEY } from '../tasks-context.ts';
import { drag, setup, task } from '../tasks-test-setup.ts';

describe('calendar', () => {
  // A Thursday.
  const TODAY = '2026-12-10';
  const calendarSetup = (
    initial: Task[],
    stored = new Map<string, string>(),
  ) => {
    if (!stored.has(LAYOUT_KEY)) stored.set(LAYOUT_KEY, 'calendar');
    return setup(initial, stored, { today: () => TODAY });
  };
  const day = (root: HTMLElement, date: string) =>
    root.querySelector<HTMLElement>(`.calendar-day[data-day="${date}"]`)!;
  const titlesIn = (element: HTMLElement) =>
    [...element.querySelectorAll('.calendar-task-title')].map(
      (span) => span.textContent,
    );
  const itemOf = (root: HTMLElement, title: string) =>
    [...root.querySelectorAll<HTMLElement>('li.calendar-task')].find(
      (li) => li.querySelector('.calendar-task-title')!.textContent === title,
    )!;
  /** The part of a task that drags: its button. */
  const handle = (root: HTMLElement, title: string) =>
    itemOf(root, title).querySelector<HTMLElement>('.calendar-task-open')!;
  const undated = (root: HTMLElement) =>
    root.querySelector<HTMLElement>('.calendar-undated')!;
  const heading = (root: HTMLElement) =>
    root.querySelector('.calendar-title')!.textContent;
  const announced = (root: HTMLElement) =>
    root.querySelector('[role="status"]')!.textContent;
  const press = (target: Element, key: string) =>
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key, altKey: true, bubbles: true }),
    );

  it('drags a task to next Friday, and the list shows the new due date', async () => {
    const t = calendarSetup([
      { ...task('Write report', 'todo', 0), dueDate: '2026-12-10' },
      { ...task('Late', 'todo', 1), dueDate: '2026-12-01' },
      { ...task('Shipped', 'done', 0), dueDate: '2026-12-01' },
      task('Someday', 'todo', 2),
    ]);
    await t.view.show();
    expect(t.root.dataset.layout).toBe('calendar');
    expect(heading(t.root)).toContain('2026');
    expect(day(t.root, TODAY).dataset.today).toBe('');
    expect(day(t.root, '2026-11-30').dataset.outside).toBe('');
    expect(titlesIn(day(t.root, TODAY))).toEqual(['Write report']);
    expect(titlesIn(undated(t.root))).toEqual(['Someday']);
    // Overdue only while not done.
    expect(itemOf(t.root, 'Late').dataset.overdue).toBe('true');
    expect(itemOf(t.root, 'Late').textContent).toContain('overdue');
    expect(itemOf(t.root, 'Shipped').dataset.overdue).toBeUndefined();

    drag('dragstart', handle(t.root, 'Write report'));
    const friday = day(t.root, '2026-12-18');
    const over = drag('dragover', friday);
    expect(over.defaultPrevented).toBe(true);
    expect(friday.classList.contains('drop-target')).toBe(true);
    drag('drop', friday);
    // Shown on the new day before the host answers.
    expect(titlesIn(day(t.root, '2026-12-18'))).toEqual(['Write report']);
    expect(t.root.querySelector('.drop-target')).toBeNull();
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.setFields',
      params: { dueDate: '2026-12-18' },
    });
    expect(announced(t.root)).toMatch(/^T-\d+ due /);
    expect(titlesIn(day(t.root, '2026-12-18'))).toEqual(['Write report']);
    expect(titlesIn(day(t.root, TODAY))).toEqual([]);

    t.root.querySelector<HTMLButtonElement>('[data-layout="list"]')!.click();
    expect(
      t.rowOf('Write report').querySelector<HTMLInputElement>('.task-due')!
        .value,
    ).toBe('2026-12-18');
    expect(t.root.querySelector('.calendar-day')).toBeNull();
  });

  it('draws only the tasks in view of a long list with no date', async () => {
    const t = calendarSetup(
      Array.from({ length: 1000 }, (_, at) => task(`Task ${at}`, 'todo', at)),
    );
    await t.view.show();
    const shown = titlesIn(undated(t.root));
    expect(shown[0]).toBe('Task 0');
    expect(shown.length).toBeGreaterThan(5);
    expect(shown.length).toBeLessThan(200);
    expect(undated(t.root).querySelector('h3')!.textContent).toBe(
      'No date (1000)',
    );
    const first = undated(t.root).querySelector('li.calendar-task')!;
    expect(first.getAttribute('aria-setsize')).toBe('1000');
  });

  it('gives an undated task a day, and drops a dated one back on the list', async () => {
    const t = calendarSetup([
      task('Someday', 'todo', 0),
      { ...task('Dated', 'todo', 1), dueDate: '2026-12-15' },
    ]);
    await t.view.show();
    drag('dragstart', handle(t.root, 'Someday'));
    drag('drop', day(t.root, '2026-12-11'));
    await t.settle();
    expect(titlesIn(day(t.root, '2026-12-11'))).toEqual(['Someday']);

    drag('dragstart', handle(t.root, 'Dated'));
    drag('dragover', undated(t.root));
    drag('drop', undated(t.root));
    // Off the calendar before the host answers.
    expect(titlesIn(undated(t.root))).toEqual(['Dated']);
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.setFields',
      params: { dueDate: null },
    });
    expect(titlesIn(undated(t.root))).toEqual(['Dated']);
    expect(announced(t.root)).toMatch(/has no date\.$/);
  });

  it('gives an undated task a date from its field, without a mouse', async () => {
    const t = calendarSetup([task('Someday', 'todo', 0)]);
    await t.view.show();
    const field = itemOf(t.root, 'Someday').querySelector<HTMLElement>(
      '.task-due',
    )!;
    field.focus();
    // A key typed on the field opens it with that key in its words.
    field.dispatchEvent(
      new KeyboardEvent('keydown', { key: '2', bubbles: true }),
    );
    const words =
      document.querySelector<HTMLInputElement>('.date-picker-input')!;
    words.value = '2026-12-14';
    words.dispatchEvent(new Event('input'));
    words.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    field.blur();
    await t.settle();
    await t.settle();
    expect(titlesIn(day(t.root, '2026-12-14'))).toEqual(['Someday']);
    expect(titlesIn(undated(t.root))).toEqual([]);
  });

  it('a drop on the same day sends nothing, and a drag lost by its task ends', async () => {
    const t = calendarSetup([
      { ...task('A', 'todo', 0), dueDate: '2026-12-15' },
    ]);
    await t.view.show();
    drag('dragstart', handle(t.root, 'A'));
    drag('drop', day(t.root, '2026-12-15'));
    await t.settle();
    expect(t.calls.some((c) => c.method === 'tasks.setFields')).toBe(false);

    // A drag that never ends holds redraws; a click anywhere ends it.
    drag('dragstart', handle(t.root, 'A'));
    t.setTasks([{ ...task('B', 'todo', 0), dueDate: '2026-12-16' }]);
    await t.view.refresh();
    expect(titlesIn(day(t.root, '2026-12-16'))).toEqual([]);
    document.dispatchEvent(new Event('pointerdown'));
    await t.settle();
    expect(titlesIn(day(t.root, '2026-12-16'))).toEqual(['B']);
  });

  it('moves a task by a day or a week with Alt and the arrows, following it to the next month', async () => {
    const t = calendarSetup([
      { ...task('A', 'todo', 0), dueDate: '2026-12-29' },
    ]);
    await t.view.show();
    const open = () =>
      itemOf(t.root, 'A').querySelector<HTMLButtonElement>(
        '.calendar-task-open',
      )!;
    open().focus();
    press(open(), 'ArrowLeft');
    expect(titlesIn(day(t.root, '2026-12-28'))).toEqual(['A']);
    expect(document.activeElement).toBe(open());
    await t.settle();
    // Past the days shown: the calendar turns to January.
    press(open(), 'ArrowDown');
    expect(day(t.root, '2027-01-04').dataset.outside).toBeUndefined();
    expect(titlesIn(day(t.root, '2027-01-04'))).toEqual(['A']);
    expect(document.activeElement).toBe(open());
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.setFields',
      params: { dueDate: '2027-01-04' },
    });
  });

  it('keeps the newest date while an older answer lands', async () => {
    const t = calendarSetup([
      { ...task('A', 'todo', 0), dueDate: '2026-12-15' },
    ]);
    await t.view.show();
    // Hold the host's answers, to let the first land after the second move.
    const held: (() => void)[] = [];
    const call = t.api.call;
    t.api.call = (method: string, params?: unknown) =>
      method === 'tasks.setFields'
        ? new Promise((resolve) =>
            held.push(() => resolve(call(method, params))),
          )
        : call(method, params);
    const open = () =>
      itemOf(t.root, 'A').querySelector<HTMLButtonElement>(
        '.calendar-task-open',
      )!;
    press(open(), 'ArrowRight');
    press(open(), 'ArrowRight');
    expect(titlesIn(day(t.root, '2026-12-17'))).toEqual(['A']);
    held[0]!();
    await t.settle();
    await t.settle();
    expect(titlesIn(day(t.root, '2026-12-17'))).toEqual(['A']);
    held[1]!();
    await t.settle();
    await t.settle();
    expect(titlesIn(day(t.root, '2026-12-17'))).toEqual(['A']);
    expect(t.calls.filter((c) => c.method === 'tasks.setFields')).toHaveLength(
      2,
    );
  });

  it('keeps the newest date when the answers land the other way round', async () => {
    const t = calendarSetup([
      { ...task('A', 'todo', 0), dueDate: '2026-12-15' },
    ]);
    await t.view.show();
    // The host stores the sends in order; the answers come back reversed.
    const call = t.api.call;
    type Answer = Awaited<ReturnType<typeof call>>;
    const answers: { resolve: (task: Answer) => void; task: Answer }[] = [];
    t.api.call = async (method: string, params?: unknown) => {
      if (method !== 'tasks.setFields') return call(method, params);
      const stored = await call(method, params);
      return new Promise<Answer>((resolve) =>
        answers.push({ resolve, task: stored }),
      );
    };
    press(handle(t.root, 'A'), 'ArrowRight');
    press(handle(t.root, 'A'), 'ArrowRight');
    await t.settle();
    expect(answers).toHaveLength(2);
    answers[1]!.resolve(answers[1]!.task);
    await t.settle();
    await t.settle();
    expect(titlesIn(day(t.root, '2026-12-17'))).toEqual(['A']);
    answers[0]!.resolve(answers[0]!.task);
    await t.settle();
    await t.settle();
    await t.settle();
    expect(titlesIn(day(t.root, '2026-12-17'))).toEqual(['A']);
    // The older answer was replaced by a fresh list, so the list agrees.
    t.root.querySelector<HTMLButtonElement>('[data-layout="list"]')!.click();
    expect(
      t.rowOf('A').querySelector<HTMLInputElement>('.task-due')!.value,
    ).toBe('2026-12-17');
  });

  it('puts a task back and says so when the host refuses the date', async () => {
    const t = calendarSetup([
      { ...task('A', 'todo', 0), dueDate: '2026-12-15' },
    ]);
    await t.view.show();
    const call = t.api.call;
    t.api.call = async (method: string, params?: unknown) => {
      if (method === 'tasks.setFields') throw new Error('refused');
      return call(method, params);
    };
    press(
      itemOf(t.root, 'A').querySelector('.calendar-task-open')!,
      'ArrowRight',
    );
    await t.settle();
    await t.settle();
    expect(titlesIn(day(t.root, '2026-12-15'))).toEqual(['A']);
    expect(announced(t.root)).toMatch(/^Could not change/);
    expect(t.errors).toHaveLength(1);
  });

  it('turns months and weeks, and remembers the range', async () => {
    const stored = new Map<string, string>();
    const t = calendarSetup([], stored);
    await t.view.show();
    const button = (key: string) =>
      t.root.querySelector<HTMLButtonElement>(`[data-focus-key="${key}"]`)!;
    expect(t.root.querySelectorAll('.calendar-day')).toHaveLength(35);
    expect(button('calendar:next').getAttribute('aria-label')).toBe(
      'Next month',
    );
    button('calendar:next').click();
    expect(day(t.root, '2027-01-31').dataset.outside).toBeUndefined();
    expect(announced(t.root)).toBe(heading(t.root));
    button('calendar:today').click();
    expect(day(t.root, TODAY).dataset.outside).toBeUndefined();

    button('calendar:week').click();
    expect(button('calendar:week').getAttribute('aria-pressed')).toBe('true');
    expect(stored.get(CALENDAR_KEY)).toBe('week');
    const week = () =>
      [...t.root.querySelectorAll<HTMLElement>('.calendar-day')].map(
        (cell) => cell.dataset.day,
      );
    expect(week()).toEqual([
      '2026-12-07',
      '2026-12-08',
      '2026-12-09',
      '2026-12-10',
      '2026-12-11',
      '2026-12-12',
      '2026-12-13',
    ]);
    button('calendar:previous').click();
    expect(week()[0]).toBe('2026-11-30');

    const again = setup([], stored, { today: () => TODAY });
    await again.view.show();
    expect(again.root.querySelectorAll('.calendar-day')).toHaveLength(7);
  });

  it('folds a full day of a month into "+N more", which opens its week', async () => {
    const t = calendarSetup(
      ['A', 'B', 'C', 'D', 'E'].map((title, i) => ({
        ...task(title, 'todo', i),
        dueDate: '2026-12-22',
      })),
    );
    await t.view.show();
    const cell = day(t.root, '2026-12-22');
    expect(titlesIn(cell)).toEqual(['A', 'B']);
    const more = cell.querySelector<HTMLButtonElement>('.calendar-more')!;
    expect(more.textContent).toBe('+3 more');
    more.click();
    expect(t.root.querySelectorAll('.calendar-day')).toHaveLength(7);
    expect(titlesIn(day(t.root, '2026-12-22'))).toEqual([
      'A',
      'B',
      'C',
      'D',
      'E',
    ]);
    expect(document.activeElement).toBe(
      itemOf(t.root, 'C').querySelector('.calendar-task-open'),
    );
  });

  it('shows only the tasks the filters and the project let through', async () => {
    const t = calendarSetup([
      { ...task('Mine', 'todo', 0), dueDate: '2026-12-15', projectId: 'p1' },
      { ...task('Other', 'todo', 1), dueDate: '2026-12-15', projectId: 'p2' },
    ]);
    await t.view.show();
    expect(titlesIn(day(t.root, '2026-12-15'))).toEqual(['Mine', 'Other']);
    t.view.setProject('p1');
    expect(titlesIn(day(t.root, '2026-12-15'))).toEqual(['Mine']);
  });
});
