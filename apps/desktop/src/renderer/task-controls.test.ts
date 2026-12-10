// @vitest-environment happy-dom
import type { Task, TaskLabel } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Picker } from './picker/picker.ts';
import { LAYOUT_KEY } from './tasks-context.ts';
import { setup, task } from './tasks-test-setup.ts';

afterEach(() => vi.useRealTimers());

describe('priority, due date and labels', () => {
  const TODAY = '2026-12-09';
  const withFields = (t: Task, fields: Partial<Task>): Task => ({
    ...t,
    ...fields,
  });
  const change = (element: HTMLInputElement | Picker, value: string) => {
    element.value = value;
    element.dispatchEvent(new Event('change'));
  };
  const label = (n: number, name: string): TaskLabel => ({
    id: `00000000-0000-4000-9000-${String(100 + n).padStart(12, '0')}`,
    name,
    color: 'red',
  });

  it('filters the board to high-priority tasks due this week, and remembers it', async () => {
    const stored = new Map([[LAYOUT_KEY, 'board']]);
    const t = setup(
      [
        withFields(task('Ship', 'todo', 0), {
          priority: 'urgent',
          dueDate: '2026-12-11',
        }),
        withFields(task('Later', 'todo', 1), {
          priority: 'high',
          dueDate: '2026-12-20',
        }),
        withFields(task('Small', 'doing', 0), {
          priority: 'low',
          dueDate: TODAY,
        }),
        withFields(task('Review', 'doing', 1), {
          priority: 'high',
          dueDate: '2026-12-07',
        }),
      ],
      stored,
      { today: () => TODAY },
    );
    await t.view.show();
    const select = (name: string) =>
      t.root.querySelector<Picker>(`[aria-label="${name}"]`)!;
    change(select('Filter by priority'), 'high');
    change(select('Filter by due date'), 'week');
    expect(t.cards('todo')).toEqual(['Ship']);
    expect(t.cards('doing')).toEqual(['Review']);
    expect(
      t.root.querySelector('.task-column[data-status="todo"] h2')!.textContent,
    ).toBe('To do (1 of 2)');
    expect(t.root.querySelector('.filter-summary')!.textContent).toBe(
      'Showing 2 of 4 tasks',
    );

    // The list shows the same tasks, and the choice survives a restart.
    t.root.querySelector<HTMLButtonElement>('[data-layout="list"]')!.click();
    expect(t.rows('todo')).toEqual(['Ship']);
    const again = setup([], stored, { today: () => TODAY });
    await again.view.show();
    expect(
      again.root.querySelector<Picker>('[aria-label="Filter by priority"]')!
        .value,
    ).toBe('high');

    const clear = t.root.querySelector<HTMLButtonElement>('.clear-filters')!;
    expect(clear.hidden).toBe(false);
    clear.click();
    expect(clear.hidden).toBe(true);
    expect(t.rows('todo')).toEqual(['Ship', 'Later']);
  });

  it('shows the fields on rows and cards and changes priority in place', async () => {
    const bug = label(1, 'Bug');
    const t = setup(
      [
        withFields(task('Fix', 'todo', 0), {
          priority: 'medium',
          dueDate: '2026-12-01',
          labels: [bug.id],
        }),
      ],
      undefined,
      { today: () => TODAY },
    );
    t.setLabels([bug]);
    await t.view.show();
    const row = t.rowOf('Fix');
    const priority = row.querySelector<Picker>('.task-priority')!;
    expect(priority.value).toBe('medium');
    const due = row.querySelector<HTMLInputElement>('.task-due')!;
    expect(due.value).toBe('2026-12-01');
    expect(due.dataset.overdue).toBe('true');
    expect(due.getAttribute('aria-label')).toMatch(/overdue$/);
    expect(row.querySelector('.task-labels')!.textContent).toBe('Bug');

    change(priority, 'urgent');
    await t.settle();
    expect(t.calls.at(-1)).toEqual({
      method: 'tasks.setFields',
      params: { id: row.dataset.id, priority: 'urgent' },
    });
    expect(t.rowOf('Fix').querySelector<Picker>('.task-priority')!.value).toBe(
      'urgent',
    );

    t.root.querySelector<HTMLButtonElement>('[data-layout="board"]')!.click();
    const card = t.cardOf('Fix');
    expect(card.querySelector<Picker>('.task-priority')!.value).toBe('urgent');
    expect(card.querySelector('.label-chip')!.textContent).toBe('Bug');
    expect(t.errors).toEqual([]);
  });

  it('stores a typed due date once it is whole, and clears it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const t = setup([task('Plan', 'todo', 0)], undefined, {
      today: () => TODAY,
    });
    await t.view.show();
    const due = () =>
      t.rowOf('Plan').querySelector<HTMLInputElement>('.task-due')!;
    due().focus();
    // Typing the year digit by digit: each step is a valid date.
    for (const value of [
      '0002-12-11',
      '0020-12-11',
      '0202-12-11',
      '2026-12-11',
    ]) {
      due().value = value;
      due().dispatchEvent(new Event('input'));
      due().dispatchEvent(new Event('change'));
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(t.calls.filter((c) => c.method === 'tasks.setFields')).toEqual([]);
    await vi.advanceTimersByTimeAsync(800);
    expect(t.calls.filter((c) => c.method === 'tasks.setFields')).toEqual([
      {
        method: 'tasks.setFields',
        params: { id: t.rowOf('Plan').dataset.id, dueDate: '2026-12-11' },
      },
    ]);
    expect(due().value).toBe('2026-12-11');
    expect(document.activeElement).toBe(due());

    // Emptied and left: cleared at once.
    due().value = '';
    due().dispatchEvent(new Event('input'));
    due().blur();
    await vi.advanceTimersByTimeAsync(0);
    expect(t.calls.at(-1)).toMatchObject({ params: { dueDate: null } });
    expect(due().value).toBe('');
  });

  it('marks an empty due date so a row shows it only on hover or focus', async () => {
    const t = setup(
      [
        task('Plan', 'todo', 0),
        withFields(task('Ship', 'todo', 1), { dueDate: '2026-12-20' }),
      ],
      undefined,
      { today: () => TODAY },
    );
    await t.view.show();
    const due = (title: string) =>
      t.rowOf(title).querySelector<HTMLInputElement>('.task-due')!;
    expect(due('Plan').dataset.empty).toBe('true');
    expect(due('Ship').dataset.empty).toBe('false');
    // Hidden by look only: still a focusable field with its name.
    expect(due('Plan').hidden).toBe(false);
    expect(due('Plan').tabIndex).not.toBe(-1);
    expect(due('Plan').getAttribute('aria-label')).toBe(
      `${t.rowOf('Plan').querySelector('.task-key')!.textContent} due date`,
    );
    // The row's controls sit in one group that wraps under the title.
    const fields = t.rowOf('Plan').querySelector('.task-row-fields')!;
    expect(fields.contains(due('Plan'))).toBe(true);
    expect(fields.querySelector('.task-status-select')).not.toBeNull();

    // Typing marks it filled; Escape takes the typing back.
    due('Plan').focus();
    due('Plan').value = '2026-12-24';
    due('Plan').dispatchEvent(new Event('input'));
    expect(due('Plan').dataset.empty).toBe('false');
    due('Plan').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(due('Plan').value).toBe('');
    expect(due('Plan').dataset.empty).toBe('true');
    expect(t.errors).toEqual([]);
  });

  it('keeps a due date being typed over a refresh from elsewhere', async () => {
    const t = setup([task('Plan', 'todo', 0)], undefined, {
      today: () => TODAY,
    });
    await t.view.show();
    const due = () =>
      t.rowOf('Plan').querySelector<HTMLInputElement>('.task-due')!;
    due().focus();
    // Picked, but not stored yet.
    due().value = '2026-12-24';
    due().dispatchEvent(new Event('input'));
    await t.view.refresh();
    expect(due().value).toBe('2026-12-24');
    expect(document.activeElement).toBe(due());
    due().blur();
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({ params: { dueDate: '2026-12-24' } });
  });

  it('puts labels on a task, makes new ones and keeps quick clicks', async () => {
    const bug = label(1, 'Bug');
    const ui = label(2, 'UI');
    const t = setup([task('Fix', 'todo', 0)], undefined, {
      today: () => TODAY,
    });
    t.setLabels([bug, ui]);
    await t.view.show();
    const button = t
      .rowOf('Fix')
      .querySelector<HTMLButtonElement>('.task-labels')!;
    expect(button.textContent).toBe('+ Label');
    // The name starts with the visible text, for voice control.
    expect(button.getAttribute('aria-label')).toMatch(/^Label, add to T-\d+$/);
    button.click();
    const picker = t.root.querySelector<HTMLElement>('.label-picker')!;
    expect(picker.hidden).toBe(false);
    expect(document.activeElement).toBe(picker.querySelector('.label-search'));
    const box = (name: string) =>
      [...picker.querySelectorAll('li')]
        .find((li) => li.textContent?.startsWith(name))!
        .querySelector<HTMLInputElement>('input[type="checkbox"]')!;

    // Two clicks before either answer: both stay.
    box('Bug').click();
    box('UI').click();
    await t.settle();
    await t.settle();
    const sent = t.calls
      .filter((c) => c.method === 'tasks.setFields')
      .map((c) => (c.params as { labels: string[] }).labels);
    expect(sent).toEqual([[bug.id], [bug.id, ui.id]]);
    expect(t.rowOf('Fix').querySelector('.task-labels')!.textContent).toBe(
      'BugUI',
    );

    // Typing a new name and Enter makes the label and adds it.
    const search = picker.querySelector<HTMLInputElement>('.label-search')!;
    search.value = 'Docs';
    search.dispatchEvent(new Event('input'));
    expect(
      picker.querySelector<HTMLButtonElement>('.label-create')!.textContent,
    ).toBe('Create “Docs”');
    search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    for (let i = 0; i < 5; i++) await t.settle();
    expect(t.calls.some((c) => c.method === 'taskLabels.create')).toBe(true);
    expect(t.rowOf('Fix').querySelector('.task-labels')!.textContent).toBe(
      'BugUIDocs',
    );

    // Escape closes it and returns to the button.
    picker.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(picker.hidden).toBe(true);
    expect(document.activeElement).toBe(
      t.rowOf('Fix').querySelector('.task-labels'),
    );
    expect(t.errors).toEqual([]);
  });

  it('recolours a label, keeping its colour menu open through a redraw', async () => {
    const bug = label(1, 'Bug');
    const t = setup([task('Fix', 'todo', 0)], undefined, {
      today: () => TODAY,
    });
    t.setLabels([bug]);
    await t.view.show();
    t.rowOf('Fix').querySelector<HTMLButtonElement>('.task-labels')!.click();
    const picker = t.root.querySelector<HTMLElement>('.label-picker')!;
    const color = () =>
      picker.querySelector<Picker>('[aria-label="Bug colour"]')!;
    // Ticked, then its colour menu opened before the host answers.
    picker.querySelector<HTMLInputElement>('input[type="checkbox"]')!.click();
    const first = color();
    expect(first.value).toBe(bug.color);
    first.focus();
    first.click();
    expect(first.open).toBe(true);
    // The answer's redraw waits for the menu, rather than closing it.
    await t.settle();
    await t.settle();
    expect(t.calls.some((c) => c.method === 'tasks.setFields')).toBe(true);
    expect(color()).toBe(first);
    expect(first.open).toBe(true);
    // Picking shows the new colour at once and saves it.
    [...picker.querySelectorAll<HTMLElement>('[role="option"]')]
      .find((option) => option.textContent === 'Green')!
      .click();
    expect(picker.querySelector('li')!.dataset.color).toBe('green');
    for (let i = 0; i < 4; i++) await t.settle();
    expect(
      t.calls.find((c) => c.method === 'taskLabels.update')!.params,
    ).toEqual({ id: bug.id, color: 'green' });
    expect(color().value).toBe('green');
    expect(t.errors).toEqual([]);
  });

  it('drops a label filter whose label was deleted', async () => {
    const bug = label(1, 'Bug');
    const t = setup(
      [
        withFields(task('Fix', 'todo', 0), { labels: [bug.id] }),
        task('Other', 'todo', 1),
      ],
      new Map([['ariadne.tasks.filters', JSON.stringify({ label: bug.id })]]),
      { today: () => TODAY },
    );
    t.setLabels([bug]);
    await t.view.show();
    expect(t.rows('todo')).toEqual(['Fix']);
    expect(
      t.rowOf('Fix').querySelector('.task-labels')!.getAttribute('aria-label'),
    ).toMatch(/^Bug, labels of T-\d+\. Change labels$/);
    t.setLabels([]);
    await t.view.refresh();
    expect(t.rows('todo')).toEqual(['Fix', 'Other']);
  });

  it('reorders only shown cards, and only by status when sorted', async () => {
    const stored = new Map([[LAYOUT_KEY, 'board']]);
    const t = setup(
      [
        withFields(task('A', 'todo', 0), { priority: 'high' }),
        task('hidden', 'todo', 1),
        withFields(task('B', 'todo', 2), { priority: 'urgent' }),
      ],
      stored,
      { today: () => TODAY },
    );
    await t.view.show();
    change(
      t.root.querySelector<Picker>('[aria-label="Filter by priority"]')!,
      'high',
    );
    const open = (title: string) =>
      t.cardOf(title).querySelector<HTMLButtonElement>('.task-card-open')!;
    open('A').focus();
    open('A').dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowDown',
        altKey: true,
        bubbles: true,
      }),
    );
    // Past B, the next shown card, not just past the hidden one.
    expect(t.cards('todo')).toEqual(['B', 'A']);
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.move',
      params: { status: 'todo', index: 2 },
    });

    change(t.root.querySelector<Picker>('[aria-label="Sort by"]')!, 'priority');
    open('A').focus();
    open('A').dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowUp',
        altKey: true,
        bubbles: true,
      }),
    );
    expect(t.cards('todo')).toEqual(['B', 'A']);
    expect(
      t.root.querySelector('.visually-hidden[role="status"]')!.textContent,
    ).toMatch(/^Sorted by priority/);
    open('A').dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowRight',
        altKey: true,
        bubbles: true,
      }),
    );
    expect(t.cards('doing')).toEqual(['A']);
    expect(t.errors).toEqual([]);
  });

  it('waits with a redraw while a button is held, so the click lands', async () => {
    const t = setup(
      [task('Plan', 'todo', 0)],
      new Map([[LAYOUT_KEY, 'board']]),
      {
        today: () => TODAY,
      },
    );
    await t.view.show();
    const open = t.cardOf('Plan').querySelector('.task-card-open')!;
    open.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    t.setTasks([task('Other', 'todo', 1)]);
    await t.view.refresh();
    // Still the card under the pointer.
    expect(open.isConnected).toBe(true);
    document.dispatchEvent(new Event('pointerup'));
    await t.settle();
    expect(t.cards('todo')).toEqual(['Other']);
  });

  it('keeps a task in view that an edit or a new task would hide', async () => {
    const stored = new Map([
      ['ariadne.tasks.filters', JSON.stringify({ priority: 'high' })],
    ]);
    const t = setup(
      [withFields(task('Big', 'todo', 0), { priority: 'high' })],
      stored,
      { today: () => TODAY },
    );
    await t.view.show();
    change(t.rowOf('Big').querySelector<Picker>('.task-priority')!, 'low');
    await t.settle();
    expect(t.rows('todo')).toEqual(['Big']);
    const add = t.root.querySelector<HTMLInputElement>('.new-task')!;
    add.value = 'New one';
    add.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await t.settle();
    expect(t.rows('todo')).toEqual(['Big', 'New one']);
    // Changing the filters lets them go.
    change(
      t.root.querySelector<Picker>('[aria-label="Filter by due date"]')!,
      'any',
    );
    expect(t.rows('todo')).toEqual([]);
  });

  it('takes only the fields from a field change, not an older status', async () => {
    const t = setup([task('A', 'todo', 0)], undefined, { today: () => TODAY });
    await t.view.show();
    const id = t.rowOf('A').dataset.id!;
    const realCall = t.api.call;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    t.api.call = async (method: string, params?: unknown) => {
      if (method !== 'tasks.setFields') return realCall(method, params);
      const answer = (await realCall(method, params)) as Task;
      await gate;
      return { ...answer, status: 'todo', position: 0 };
    };
    change(t.rowOf('A').querySelector<Picker>('.task-priority')!, 'high');
    const status = t.rowOf('A').querySelector<Picker>('.task-status-select')!;
    change(status, 'doing');
    await t.settle();
    release();
    await t.settle();
    await t.settle();
    expect(t.rows('doing')).toEqual(['A']);
    expect(t.rowOf('A').querySelector<Picker>('.task-priority')!.value).toBe(
      'high',
    );
    expect(id).toBeTruthy();
  });

  it('forgets a stored label filter once that label is gone', async () => {
    const stored = new Map([
      ['ariadne.tasks.filters', JSON.stringify({ label: label(9, 'X').id })],
    ]);
    const t = setup([task('A', 'todo', 0)], stored, { today: () => TODAY });
    await t.view.show();
    expect(t.rows('todo')).toEqual(['A']);
    expect(JSON.parse(stored.get('ariadne.tasks.filters')!).label).toBe('any');
  });

  it('keeps label changes for one task out of another opened meanwhile', async () => {
    const bug = label(1, 'Bug');
    const t = setup(
      [task('A', 'todo', 0), withFields(task('B', 'todo', 1), { labels: [] })],
      undefined,
      { today: () => TODAY },
    );
    t.setLabels([bug]);
    await t.view.show();
    const realCall = t.api.call;
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let first = true;
    t.api.call = async (method: string, params?: unknown) => {
      const answer = await realCall(method, params);
      if (method === 'tasks.setFields' && first) {
        first = false;
        await gate;
      }
      return answer;
    };
    const picker = t.root.querySelector<HTMLElement>('.label-picker')!;
    const box = () =>
      picker.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
    t.rowOf('A').querySelector<HTMLButtonElement>('.task-labels')!.click();
    box().click();
    // Open B before A's answer arrives.
    t.rowOf('B').querySelector<HTMLButtonElement>('.task-labels')!.click();
    expect(box().checked).toBe(false);
    release();
    await t.settle();
    await t.settle();
    expect(t.rowOf('A').querySelector('.task-labels')!.textContent).toBe('Bug');
    // B still follows its own labels.
    expect(box().checked).toBe(false);
    box().click();
    await t.settle();
    expect(t.calls.at(-1)).toEqual({
      method: 'tasks.setFields',
      params: { id: t.rowOf('B').dataset.id, labels: [bug.id] },
    });
    expect(t.rowOf('B').querySelector('.task-labels')!.textContent).toBe('Bug');
  });
});
