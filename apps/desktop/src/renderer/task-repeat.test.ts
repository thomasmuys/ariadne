// @vitest-environment happy-dom
import type { Task, TaskRepeat } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import type { Picker } from './picker/picker.ts';
import { LAYOUT_KEY } from './tasks-context.ts';
import { copiesAndRepeats } from './task-moves.ts';
import { repeatFor, toggledDays } from './task-repeat.ts';
import { setup, task } from './tasks-test-setup.ts';

const WEEKLY: TaskRepeat = { rule: 'weekly', days: ['thu'], from: 'due' };

function pick(root: HTMLElement, name: string, value: string): void {
  const picker = root.querySelector<Picker>(`[aria-label="${name}"]`)!;
  picker.value = value;
  picker.dispatchEvent(new Event('change'));
}

/** The repeat icon's words in a row, card or cell; undefined without one. */
const repeatWords = (row: Element) =>
  row.querySelector('.task-repeat-mark')?.getAttribute('title') ?? undefined;

describe('repeatFor', () => {
  it('starts a weekly repeat on the due date’s weekday, or today’s', () => {
    // 2026-12-10 is a Thursday, 2026-12-14 a Monday.
    expect(
      repeatFor(
        'weekly',
        { repeat: null, dueDate: '2026-12-14' },
        '2026-12-10',
      ),
    ).toEqual({ rule: 'weekly', days: ['mon'], from: 'due' });
    expect(
      repeatFor('weekly', { repeat: null, dueDate: null }, '2026-12-10'),
    ).toEqual({ rule: 'weekly', days: ['thu'], from: 'due' });
  });

  it('keeps what to count from, and stops with none', () => {
    const repeat: TaskRepeat = { rule: 'daily', from: 'done' };
    expect(
      repeatFor('everyDays', { repeat, dueDate: null }, '2026-12-10'),
    ).toEqual({ rule: 'everyDays', days: 2, from: 'done' });
    expect(
      repeatFor('none', { repeat, dueDate: null }, '2026-12-10'),
    ).toBeNull();
  });
});

describe('toggledDays', () => {
  it('adds a day in week order and never takes the last one off', () => {
    expect(toggledDays(['thu'], 'mon')).toEqual(['mon', 'thu']);
    expect(toggledDays(['mon', 'thu'], 'mon')).toEqual(['thu']);
    expect(toggledDays(['thu'], 'thu')).toEqual(['thu']);
  });
});

describe('copiesAndRepeats', () => {
  it('takes the copy and the handed-on repeat from an answer a later move overtook', () => {
    const playtest = { ...task('Playtest', 'done', 0), repeat: WEEKLY };
    const other = task('Ship', 'todo', 0);
    const copy = { ...task('Playtest', 'todo', 1), repeat: WEEKLY };
    expect(
      copiesAndRepeats(
        [playtest, other],
        [{ ...playtest, status: 'todo', repeat: null }, other, copy],
      ),
    ).toEqual([{ ...playtest, repeat: null }, copy]);
  });
});

describe('repeating tasks in the task view', () => {
  it('sets a weekly repeat from the open task and picks its days', async () => {
    const playtest = { ...task('Playtest', 'todo', 0), dueDate: '2026-12-10' };
    const t = setup([playtest]);
    await t.view.show(playtest.id);

    pick(t.root, `${playtest.key} repeat`, 'weekly');
    await t.settle();
    expect(t.calls.at(-1)).toEqual({
      method: 'tasks.setFields',
      params: { id: playtest.id, repeat: WEEKLY },
    });

    const day = (name: string) =>
      [...t.root.querySelectorAll<HTMLButtonElement>('.task-repeat-day')].find(
        (b) => b.textContent === name,
      )!;
    expect(day('Thu').getAttribute('aria-pressed')).toBe('true');
    day('Mon').click();
    await t.settle();
    expect(t.calls.at(-1)?.params).toEqual({
      id: playtest.id,
      repeat: { rule: 'weekly', days: ['mon', 'thu'], from: 'due' },
    });

    pick(t.root, `${playtest.key} counts the next date from`, 'done');
    await t.settle();
    expect(t.calls.at(-1)?.params).toEqual({
      id: playtest.id,
      repeat: { rule: 'weekly', days: ['mon', 'thu'], from: 'done' },
    });

    pick(t.root, `${playtest.key} repeat`, 'none');
    await t.settle();
    expect(t.calls.at(-1)?.params).toEqual({ id: playtest.id, repeat: null });
    expect(t.root.querySelector('.task-repeat-days')).toBeNull();
  });

  it('builds quick day toggles on each other across a redraw', async () => {
    const playtest = { ...task('Playtest', 'todo', 0), repeat: WEEKLY };
    const t = setup([playtest]);
    await t.view.show(playtest.id);
    const call = t.api.call;
    const held: (() => void)[] = [];
    t.api.call = async (method: string, params?: unknown) => {
      const answer = await call(method, params);
      if (method !== 'tasks.setFields') return answer;
      await new Promise<void>((resolve) => held.push(resolve));
      return answer;
    };
    const day = (name: string) =>
      [...t.root.querySelectorAll<HTMLButtonElement>('.task-repeat-day')].find(
        (b) => b.textContent === name,
      )!;
    day('Mon').click();
    day('Tue').click();
    await t.settle();
    // The answer to Mon draws the field again before Tue's lands.
    held[0]!();
    await t.settle();
    expect(day('Tue').getAttribute('aria-pressed')).toBe('true');
    day('Wed').click();
    await t.settle();
    expect(t.calls.at(-1)?.params).toEqual({
      id: playtest.id,
      repeat: {
        rule: 'weekly',
        days: ['mon', 'tue', 'wed', 'thu'],
        from: 'due',
      },
    });
    held.forEach((release) => release());
    await t.settle();
  });

  it('saves every few days on Enter and puts back a gap out of range', async () => {
    const chore = {
      ...task('Water plants', 'todo', 0),
      repeat: { rule: 'everyDays', days: 2, from: 'due' } as TaskRepeat,
    };
    const t = setup([chore]);
    await t.view.show(chore.id);
    const gap = () =>
      t.root.querySelector<HTMLInputElement>('.task-repeat-gap-input')!;
    gap().value = '400';
    gap().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(gap().value).toBe('2');
    gap().value = '3';
    gap().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    gap().dispatchEvent(new Event('blur'));
    await t.settle();
    // Still typing in it, so the field is not drawn again: what to count
    // from builds on the gap just sent, not on the one it was drawn with.
    gap().focus();
    pick(t.root, `${chore.key} counts the next date from`, 'done');
    await t.settle();
    const saves = t.calls.filter((c) => c.method === 'tasks.setFields');
    expect(saves.map((c) => c.params)).toEqual([
      { id: chore.id, repeat: { rule: 'everyDays', days: 3, from: 'due' } },
      { id: chore.id, repeat: { rule: 'everyDays', days: 3, from: 'done' } },
    ]);
  });

  it('shows the next copy in the list as soon as a repeating task is ticked', async () => {
    const playtest: Task = {
      ...task('Playtest', 'todo', 0),
      dueDate: '2026-12-10',
      repeat: WEEKLY,
    };
    const copy: Task = {
      ...task('Playtest', 'todo', 0),
      dueDate: '2026-12-17',
      repeat: WEEKLY,
    };
    const t = setup([playtest]);
    await t.view.show();
    expect(repeatWords(t.rowOf('Playtest'))).toBe('Repeats weekly on Thu');
    const call = t.api.call;
    // The host answers with the finished task and the copy it made.
    t.api.call = async (method: string, params?: unknown) => {
      const answer = await call(method, params);
      if (method !== 'tasks.move') return answer;
      const done = { ...playtest, status: 'done' as const, repeat: null };
      t.setTasks([done, copy]);
      return [done, copy];
    };
    const box = t
      .rowOf('Playtest')
      .querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    box.checked = true;
    box.dispatchEvent(new Event('change'));
    await t.settle();
    expect(t.rows('todo')).toEqual(['Playtest']);
    expect(t.rows('done')).toEqual(['Playtest']);
    const [open] = [...t.root.querySelectorAll('[data-status="todo"] li.task')];
    expect(repeatWords(open!)).toBe('Repeats weekly on Thu');
  });

  it('marks repeating tasks on the board and in the table', async () => {
    const playtest = { ...task('Playtest', 'todo', 0), repeat: WEEKLY };
    const once = task('Ship', 'todo', 1);
    const board = setup([playtest, once], new Map([[LAYOUT_KEY, 'board']]));
    await board.view.show();
    expect(repeatWords(board.cardOf('Playtest'))).toBe('Repeats weekly on Thu');
    expect(repeatWords(board.cardOf('Ship'))).toBeUndefined();

    const table = setup([playtest, once], new Map([[LAYOUT_KEY, 'table']]));
    await table.view.show();
    const keyCells = [
      ...table.root.querySelectorAll('.task-table [data-column="key"]'),
    ].filter((cell) => cell.closest('tbody'));
    expect(keyCells.map((cell) => cell.textContent)).toEqual([
      `${playtest.key}Repeats weekly on Thu`,
      once.key,
    ]);
  });
});
