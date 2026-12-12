// @vitest-environment happy-dom
import { localDay } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Picker } from '../picker/picker.ts';
import { LAYOUT_KEY } from '../tasks/tasks-context.ts';
import { setup, task } from '../tasks/tasks-test-setup.ts';

type Harness = ReturnType<typeof setup>;

const click = (target: Element, keys: MouseEventInit = {}) => {
  target.dispatchEvent(
    new MouseEvent('mousedown', { bubbles: true, cancelable: true, ...keys }),
  );
  target.dispatchEvent(
    new MouseEvent('click', { bubbles: true, cancelable: true, ...keys }),
  );
};

const key = (target: EventTarget, init: KeyboardEventInit) =>
  target.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
  );

const bar = (t: Harness) =>
  t.root.querySelector<HTMLElement>('.task-bulk-bar')!;

/** Picks `value` in the bar's picker named by `label`. */
function pick(t: Harness, label: string, value: string): void {
  const picker = bar(t).querySelector<Picker>(`[aria-label^="${label}"]`)!;
  picker.value = value;
  picker.dispatchEvent(new Event('change'));
}

const selected = (t: Harness) =>
  [...t.root.querySelectorAll<HTMLElement>('[data-selected="true"]')].map(
    (row) =>
      row.querySelector<HTMLTextAreaElement>('.task-title')?.value ??
      row.querySelector('.task-card-title')?.textContent ??
      row.querySelector('.db-title')?.textContent,
  );

const bulkCalls = (t: Harness) =>
  t.calls.filter((c) => c.method.endsWith('Many'));

afterEach(() => vi.useRealTimers());

describe('selecting several tasks', () => {
  it('sets the priority of three tasks at once, and undo puts them back', async () => {
    const t = setup([
      task('A', 'todo', 0),
      task('B', 'todo', 1),
      task('C', 'doing', 0),
      task('D', 'doing', 1),
    ]);
    await t.view.show();
    expect(bar(t).hidden).toBe(true);

    click(t.rowOf('A').querySelector('.task-title')!, { ctrlKey: true });
    click(t.rowOf('B').querySelector('.task-key')!, { metaKey: true });
    click(t.rowOf('D'), { ctrlKey: true });
    expect(selected(t)).toEqual(['A', 'B', 'D']);
    expect(bar(t).hidden).toBe(false);
    expect(bar(t).textContent).toContain('3 tasks selected');
    expect(
      t.rowOf('A').querySelector('.task-key')!.getAttribute('aria-description'),
    ).toBe('Selected');
    // A Ctrl-click selects: it opens nothing.
    expect(t.root.querySelector<HTMLElement>('.task-detail')!.hidden).toBe(
      true,
    );

    pick(t, 'Set the priority', 'priority:high');
    await t.settle();
    expect(bulkCalls(t)).toEqual([
      {
        method: 'tasks.changeMany',
        params: {
          ids: [
            t.rowOf('A').dataset.id,
            t.rowOf('B').dataset.id,
            t.rowOf('D').dataset.id,
          ],
          change: { field: 'priority', priority: 'high' },
        },
      },
    ]);
    const priorities = () =>
      ['A', 'B', 'C', 'D'].map(
        (title) =>
          t.rowOf(title).querySelector<Picker>('.task-priority')!.value,
      );
    expect(priorities()).toEqual(['high', 'high', 'none', 'high']);
    // Still selected, for another change.
    expect(selected(t)).toEqual(['A', 'B', 'D']);

    bar(t)
      .querySelector<HTMLButtonElement>(
        'button[aria-keyshortcuts="Control+Z"]',
      )!
      .click();
    await t.settle();
    await t.settle();
    expect(bulkCalls(t).at(-1)!.method).toBe('tasks.undoMany');
    expect(priorities()).toEqual(['none', 'none', 'none', 'none']);
  });

  it('selects a range with Shift-click, all with Ctrl+A, and none with Escape', async () => {
    const t = setup([
      task('A', 'todo', 0),
      task('B', 'todo', 1),
      task('C', 'todo', 2),
      task('D', 'done', 0),
    ]);
    await t.view.show();
    click(t.rowOf('B'), { ctrlKey: true });
    click(t.rowOf('D'), { shiftKey: true });
    expect(selected(t)).toEqual(['B', 'C', 'D']);
    // Ctrl-click takes one out again.
    click(t.rowOf('C'), { ctrlKey: true });
    expect(selected(t)).toEqual(['B', 'D']);

    // Not while typing in a field: there Ctrl+A selects its text.
    const title = t.rowOf('A').querySelector('.task-title')!;
    expect(key(title, { key: 'a', ctrlKey: true })).toBe(true);
    expect(selected(t)).toEqual(['B', 'D']);

    key(document.body, { key: 'a', ctrlKey: true });
    expect(selected(t)).toEqual(['A', 'B', 'C', 'D']);
    key(document.body, { key: 'Escape' });
    expect(selected(t)).toEqual([]);
    expect(bar(t).hidden).toBe(true);
  });

  it('picks the focused task with Shift+Space', async () => {
    const t = setup([task('A', 'todo', 0), task('B', 'todo', 1)]);
    await t.view.show();
    const keyButton = t.rowOf('B').querySelector<HTMLElement>('.task-key')!;
    key(keyButton, { key: ' ', shiftKey: true });
    expect(selected(t)).toEqual(['B']);
  });

  it('selects cards on the board and moves them to another status', async () => {
    const t = setup(
      [task('A', 'todo', 0), task('B', 'todo', 1), task('C', 'doing', 0)],
      new Map([[LAYOUT_KEY, 'board']]),
    );
    await t.view.show();
    click(t.cardOf('A').querySelector('.task-card-open')!, { ctrlKey: true });
    click(t.cardOf('C').querySelector('.task-card-open')!, { shiftKey: true });
    expect(selected(t)).toEqual(['A', 'B', 'C']);
    expect(t.root.querySelector<HTMLElement>('.task-detail')!.hidden).toBe(
      true,
    );

    pick(t, 'Set the status', 'status:done');
    await t.settle();
    expect(t.cards('done')).toEqual(['A', 'B', 'C']);
  });

  it('selects rows of the table in the order it shows them', async () => {
    const t = setup(
      [task('A', 'todo', 0), task('B', 'done', 0), task('C', 'todo', 1)],
      new Map([[LAYOUT_KEY, 'table']]),
    );
    await t.view.show();
    const row = (title: string) =>
      [
        ...t.root.querySelectorAll<HTMLElement>(
          '.task-db-table tbody .db-title',
        ),
      ].find((cell) => cell.textContent === title)!;
    click(row('A'), { ctrlKey: true });
    click(row('C'), { shiftKey: true });
    // To do comes first: B, in Done, is not between them.
    expect(selected(t)).toEqual(['A', 'C']);
  });

  it('deletes the selected tasks on a second press', async () => {
    const t = setup([
      task('A', 'todo', 0),
      task('B', 'todo', 1),
      task('C', 'todo', 2),
    ]);
    await t.view.show();
    click(t.rowOf('A'), { ctrlKey: true });
    click(t.rowOf('C'), { ctrlKey: true });
    const remove = [...bar(t).querySelectorAll('button')].find(
      (b) => b.textContent === 'Delete',
    )!;
    remove.click();
    expect(bulkCalls(t)).toEqual([]);
    remove.click();
    await t.settle();
    await t.settle();
    expect(bulkCalls(t).map((c) => c.method)).toEqual(['tasks.deleteMany']);
    expect(t.rows('todo')).toEqual(['B']);
    expect(bar(t).hidden).toBe(true);
  });

  it('moves the selected tasks to the trash, and Ctrl+Z brings them back', async () => {
    const notify = vi.fn();
    const changed = vi.fn();
    const t = setup(
      [task('A', 'todo', 0), task('B', 'todo', 1), task('C', 'todo', 2)],
      undefined,
      { trash: { notify, changed } },
    );
    await t.view.show();
    click(t.rowOf('A'), { ctrlKey: true });
    click(t.rowOf('C'), { ctrlKey: true });
    const remove = [...bar(t).querySelectorAll('button')].find(
      (b) => b.textContent === 'Delete',
    )!;
    remove.click();
    remove.click();
    await t.settle();
    await t.settle();
    expect(t.rows('todo')).toEqual(['B']);
    expect(notify).toHaveBeenCalledWith(
      'Moved 2 tasks to the trash.',
      expect.objectContaining({ label: 'Undo' }),
    );
    expect(changed).toHaveBeenCalledTimes(1);
    key(document.body, { key: 'z', ctrlKey: true });
    await t.settle();
    await t.settle();
    await t.settle();
    expect(t.calls.filter((c) => c.method === 'tasks.untrash')).toHaveLength(1);
    expect(t.rows('todo')).toEqual(['A', 'B', 'C']);
    expect(changed).toHaveBeenCalledTimes(2);
    // Undone once: a second Ctrl+Z has nothing left to bring back.
    key(document.body, { key: 'z', ctrlKey: true });
    await t.settle();
    expect(t.calls.filter((c) => c.method === 'tasks.untrash')).toHaveLength(1);
  });

  it('drops tasks from the selection once they no longer show', async () => {
    const t = setup([task('A', 'todo', 0), task('B', 'todo', 1)]);
    await t.view.show();
    click(t.rowOf('A'), { ctrlKey: true });
    click(t.rowOf('B'), { ctrlKey: true });
    t.setTasks(
      [task('B2', 'todo', 0)].map((b) => ({
        ...b,
        id: t.rowOf('B').dataset.id!,
      })),
    );
    await t.view.refresh();
    expect(bar(t).textContent).toContain('1 task selected');
  });

  it('undoes the last change with Ctrl+Z, but not in a text field', async () => {
    const t = setup([task('A', 'todo', 0), task('B', 'todo', 1)]);
    await t.view.show();
    key(document.body, { key: 'a', ctrlKey: true });
    pick(t, 'Set the priority', 'priority:low');
    await t.settle();
    const title = t.rowOf('A').querySelector('.task-title')!;
    key(title, { key: 'z', ctrlKey: true });
    expect(bulkCalls(t).map((c) => c.method)).toEqual(['tasks.changeMany']);
    key(document.body, { key: 'z', ctrlKey: true });
    await t.settle();
    await t.settle();
    expect(bulkCalls(t).map((c) => c.method)).toEqual([
      'tasks.changeMany',
      'tasks.undoMany',
    ]);
  });

  it('sets a due date typed in words on the selected tasks', async () => {
    const t = setup([task('A', 'todo', 0)]);
    await t.view.show();
    click(t.rowOf('A'), { ctrlKey: true });
    const field = bar(t).querySelector<HTMLButtonElement>('.date-picker')!;
    field.click();
    const words = bar(t).querySelector<HTMLInputElement>('.date-picker-input')!;
    words.value = '2027-01-05';
    words.dispatchEvent(new Event('input'));
    key(words, { key: 'Enter' });
    expect(bulkCalls(t).map((c) => c.params)).toEqual([
      {
        ids: [t.rowOf('A').dataset.id],
        change: { field: 'dueDate', dueDate: '2027-01-05' },
      },
    ]);
    // The bar's field names no day: the tasks may have different ones.
    expect(field.textContent).toBe('Due date');
    // So No date still clears them.
    await t.settle();
    field.click();
    bar(t)
      .querySelector<HTMLButtonElement>('.date-picker-choice:last-child')!
      .click();
    expect(bulkCalls(t).at(-1)?.params).toMatchObject({
      change: { field: 'dueDate', dueDate: null },
    });
  });

  it('leaves a title being edited to its own Shift-click', async () => {
    const t = setup([task('A', 'todo', 0)]);
    await t.view.show();
    const title = t
      .rowOf('A')
      .querySelector<HTMLTextAreaElement>('.task-title')!;
    title.focus();
    click(title, { shiftKey: true });
    expect(selected(t)).toEqual([]);
  });

  it('puts the focus on the next task after deleting from the bar', async () => {
    const t = setup([
      task('A', 'todo', 0),
      task('B', 'todo', 1),
      task('C', 'todo', 2),
    ]);
    await t.view.show();
    click(t.rowOf('A'), { ctrlKey: true });
    click(t.rowOf('B'), { ctrlKey: true });
    const remove = [...bar(t).querySelectorAll('button')].find(
      (b) => b.textContent === 'Delete',
    )!;
    remove.focus();
    remove.click();
    remove.click();
    await t.settle();
    await t.settle();
    expect(document.activeElement).toBe(
      t.rowOf('C').querySelector('.task-key'),
    );
  });
});

describe('Ctrl+T, Today', () => {
  it('adds the task whose row has focus, then takes it out again', async () => {
    const t = setup([task('A', 'todo', 0), task('B', 'todo', 1)]);
    await t.view.show();
    const keyButton = t.rowOf('B').querySelector<HTMLElement>('.task-key')!;
    keyButton.focus();
    key(keyButton, { key: 't', ctrlKey: true });
    await t.settle();
    expect(bulkCalls(t).at(-1)).toEqual({
      method: 'tasks.changeMany',
      params: {
        ids: [t.rowOf('B').dataset.id],
        change: { field: 'today', on: true, day: localDay() },
      },
    });
    t.rowOf('B').querySelector<HTMLElement>('.task-key')!.focus();
    key(document.activeElement!, { key: 't', ctrlKey: true });
    await t.settle();
    expect(bulkCalls(t).at(-1)?.params).toMatchObject({
      change: { field: 'today', on: false },
    });
  });

  it('adds every selected task through the bar, which can undo it', async () => {
    const t = setup([task('A', 'todo', 0), task('B', 'todo', 1)]);
    await t.view.show();
    click(t.rowOf('A'), { ctrlKey: true });
    click(t.rowOf('B'), { ctrlKey: true });
    key(t.rowOf('A').querySelector('.task-key')!, { key: 't', ctrlKey: true });
    await t.settle();
    expect(bulkCalls(t).at(-1)?.params).toMatchObject({
      ids: [t.rowOf('A').dataset.id, t.rowOf('B').dataset.id],
      change: { field: 'today', on: true },
    });
    expect(bar(t).textContent).toContain('Undo');
  });
});
