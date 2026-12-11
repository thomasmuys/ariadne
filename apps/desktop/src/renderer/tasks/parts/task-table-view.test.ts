// @vitest-environment happy-dom
import type { Task } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Picker } from '../../picker/picker.ts';
import { LAYOUT_KEY } from '../tasks-context.ts';
import { setup, task } from '../tasks-test-setup.ts';

afterEach(() => vi.useRealTimers());

describe('table', () => {
  const TODAY = '2026-12-09';
  const tableSetup = (initial: Task[], stored = new Map<string, string>()) => {
    if (!stored.has(LAYOUT_KEY)) stored.set(LAYOUT_KEY, 'table');
    return setup(initial, stored, { today: () => TODAY });
  };
  const tableRows = (root: HTMLElement) =>
    [
      ...root.querySelectorAll<HTMLTextAreaElement>(
        '.task-table tbody .task-title',
      ),
    ].map((input) => input.value);
  const headers = (root: HTMLElement) =>
    [...root.querySelectorAll<HTMLElement>('.task-table thead th')].map(
      (th) => th.dataset.column,
    );
  const sortButton = (root: HTMLElement, column: string) =>
    root.querySelector<HTMLButtonElement>(
      `.task-table th[data-column="${column}"] button`,
    )!;
  const rowOf = (root: HTMLElement, title: string) =>
    [
      ...root.querySelectorAll<HTMLTableRowElement>('.task-table tbody tr'),
    ].find(
      (tr) =>
        tr.querySelector<HTMLTextAreaElement>('.task-title')!.value === title,
    )!;

  it('sorts by due date from a header and changes a status from a cell; the board shows it', async () => {
    const stored = new Map<string, string>();
    const t = tableSetup(
      [
        { ...task('Undated', 'todo', 0) },
        { ...task('Late', 'todo', 1), dueDate: '2026-12-20' },
        { ...task('Soon', 'doing', 0), dueDate: '2026-12-10' },
      ],
      stored,
    );
    await t.view.show();
    expect(t.root.dataset.layout).toBe('table');
    expect(headers(t.root)).toEqual([
      'key',
      'title',
      'status',
      'priority',
      'due',
      'labels',
      'type',
      'parent',
      'progress',
    ]);
    // Board order until a header is clicked.
    expect(tableRows(t.root)).toEqual(['Undated', 'Late', 'Soon']);

    sortButton(t.root, 'due').click();
    expect(tableRows(t.root)).toEqual(['Soon', 'Late', 'Undated']);
    expect(
      t.root
        .querySelector('.task-table th[data-column="due"]')!
        .getAttribute('aria-sort'),
    ).toBe('ascending');
    sortButton(t.root, 'due').click();
    expect(tableRows(t.root)).toEqual(['Late', 'Soon', 'Undated']);

    const status = rowOf(t.root, 'Late').querySelector<Picker>(
      '.task-status-select',
    )!;
    status.value = 'done';
    status.dispatchEvent(new Event('change'));
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.move',
      params: { status: 'done' },
    });
    expect(rowOf(t.root, 'Late').dataset.status).toBe('done');

    t.root.querySelector<HTMLButtonElement>('[data-layout="board"]')!.click();
    expect(t.cards('done')).toEqual(['Late']);
    expect(t.root.querySelector('.task-table tbody tr')).toBeNull();

    // The sort is remembered, and so is the table.
    t.root.querySelector<HTMLButtonElement>('[data-layout="table"]')!.click();
    const again = setup([], stored);
    await again.view.show();
    expect(again.root.dataset.layout).toBe('table');
    expect(
      again.root
        .querySelector('.task-table th[data-column="due"]')!
        .getAttribute('aria-sort'),
    ).toBe('descending');
  });

  it('a third click on a header goes back to board order', async () => {
    const t = tableSetup([task('B', 'todo', 0), task('A', 'todo', 1)]);
    await t.view.show();
    const title = () => sortButton(t.root, 'title');
    title().click();
    expect(tableRows(t.root)).toEqual(['A', 'B']);
    title().click();
    expect(tableRows(t.root)).toEqual(['B', 'A']);
    title().click();
    expect(tableRows(t.root)).toEqual(['B', 'A']);
    expect(
      t.root
        .querySelector('.task-table th[data-column="title"]')!
        .getAttribute('aria-sort'),
    ).toBe('none');
    // The list's and board's Display menu does not apply here.
    expect(t.root.querySelector<HTMLElement>('.task-display')!.hidden).toBe(
      true,
    );
  });

  it('hides, shows and reorders columns, and remembers them', async () => {
    const stored = new Map<string, string>();
    const t = tableSetup([task('A', 'todo', 0)], stored);
    await t.view.show();
    const menu = t.root.querySelector<HTMLDetailsElement>('.table-columns')!;
    expect(menu.hidden).toBe(false);
    const box = (column: string) =>
      menu.querySelector<HTMLInputElement>(
        `li[data-column="${column}"] input`,
      )!;
    expect(box('key').disabled).toBe(true);
    box('labels').checked = false;
    box('labels').dispatchEvent(new Event('change'));
    box('created').checked = true;
    box('created').dispatchEvent(new Event('change'));
    expect(headers(t.root)).not.toContain('labels');
    expect(headers(t.root).at(-1)).toBe('created');

    menu
      .querySelector<HTMLButtonElement>('[aria-label="Move Due up"]')!
      .click();
    expect(headers(t.root).slice(0, 5)).toEqual([
      'key',
      'title',
      'status',
      'due',
      'priority',
    ]);
    // Alt and an arrow on a header moves it too, past hidden columns.
    sortButton(t.root, 'type').focus();
    sortButton(t.root, 'type').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', altKey: true }),
    );
    expect(headers(t.root).slice(4, 6)).toEqual(['type', 'priority']);
    expect(document.activeElement).toBe(sortButton(t.root, 'type'));

    const again = setup([task('B', 'todo', 0)], stored);
    await again.view.show();
    expect(headers(again.root)).toEqual(headers(t.root));
    // Leaving the table hides the column menu.
    again.root
      .querySelector<HTMLButtonElement>('[data-layout="list"]')!
      .click();
    expect(
      again.root.querySelector<HTMLDetailsElement>('.table-columns')!.hidden,
    ).toBe(true);
  });

  it('edits titles, priority, due dates and parents in cells', async () => {
    const epic = { ...task('Combat', 'doing', 0), kind: 'epic' as const };
    const hit = { ...task('Hit boxes', 'todo', 0), parentId: epic.id };
    const loose = task('Menu music', 'todo', 1);
    const t = tableSetup([epic, hit, loose]);
    await t.view.show();

    const title = rowOf(
      t.root,
      'Menu music',
    ).querySelector<HTMLTextAreaElement>('.task-title')!;
    title.focus();
    title.value = 'Menu theme';
    title.dispatchEvent(new Event('input'));
    title.blur();
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.rename',
      params: { id: loose.id, title: 'Menu theme' },
    });

    const priority = rowOf(t.root, 'Menu theme').querySelector<Picker>(
      '.task-priority',
    )!;
    priority.value = 'high';
    priority.dispatchEvent(new Event('change'));
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.setFields',
      params: { id: loose.id, priority: 'high' },
    });

    const parent = rowOf(t.root, 'Menu theme').querySelector<Picker>(
      '.task-parent-select',
    )!;
    // Only the current parent is listed until the menu is used.
    expect(parent.choices).toHaveLength(1);
    parent.focus();
    expect([...parent.choices].map((o) => o.value)).toContain(epic.id);
    parent.value = epic.id;
    parent.dispatchEvent(new Event('change'));
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.setFields',
      params: { id: loose.id, parentId: epic.id },
    });
    // Redraws wait while the menu has focus; then the epic counts it.
    parent.blur();
    await t.settle();
    expect(
      rowOf(t.root, 'Combat').querySelector('.task-progress')!.textContent,
    ).toContain('0/2');

    // The key opens the task, and going back lands on it again.
    const key = rowOf(t.root, 'Hit boxes').querySelector<HTMLButtonElement>(
      '.task-open',
    )!;
    key.click();
    await t.settle();
    expect(t.root.querySelector<HTMLElement>('.task-detail')!.hidden).toBe(
      false,
    );
    t.root.querySelector<HTMLButtonElement>('.task-back')!.click();
    expect(document.activeElement?.textContent).toBe(hit.key);
  });

  it('checks which type a row can take only once its menu is used', async () => {
    const epic = { ...task('Combat', 'doing', 0), kind: 'epic' as const };
    const hit = { ...task('Hit boxes', 'todo', 0), parentId: epic.id };
    const draw = { ...task('Draw boxes', 'todo', 1), parentId: hit.id };
    const t = tableSetup([epic, hit, draw]);
    await t.view.show();
    const kind = rowOf(t.root, 'Combat').querySelector<Picker>(
      '.task-kind-select',
    )!;
    const asTask = () => kind.choices.find((o) => o.value === 'task')!;
    // Checking reads the whole tree, so a drawn row leaves it out (#799).
    expect(asTask().disabled).toBeFalsy();
    kind.focus();
    expect(asTask().disabled).toBe(true);
    expect(asTask().title).toMatch(/only an epic/);
    expect(kind.value).toBe('epic');
  });

  it("gives each run of other projects' field columns one empty cell", async () => {
    const A = '00000000-0000-4000-c000-00000000000a';
    const B = '00000000-0000-4000-c000-00000000000b';
    const field = (n: number, projectId: string) => ({
      id: `00000000-0000-4000-b000-00000000000${n}`,
      projectId,
      name: `Field ${n}`,
      type: 'text' as const,
      choices: [],
    });
    const inA = { ...task('In A', 'todo', 0), projectId: A };
    const inB = { ...task('In B', 'todo', 1), projectId: B };
    const t = tableSetup([inA, inB]);
    t.setFields([field(1, A), field(2, B), field(3, B)]);
    await t.view.show();
    const shown = headers(t.root).length;
    const cells = (title: string) =>
      [...rowOf(t.root, title).cells].map((cell) =>
        cell.classList.contains('task-table-others')
          ? `others ${cell.colSpan}`
          : cell.dataset.column!,
      );
    expect(cells('In A').slice(-2)).toEqual([
      `field:${field(1, A).id}`,
      'others 2',
    ]);
    expect(cells('In B').slice(-3)).toEqual([
      'others 1',
      `field:${field(2, B).id}`,
      `field:${field(3, B).id}`,
    ]);
    // Every row still spans every column.
    for (const title of ['In A', 'In B']) {
      const span = [...rowOf(t.root, title).cells].reduce(
        (sum, cell) => sum + cell.colSpan,
        0,
      );
      expect(span).toBe(shown);
    }
  });

  it('applies the filters and says when nothing matches', async () => {
    const t = tableSetup(
      [
        { ...task('High', 'todo', 0), priority: 'high' },
        task('Plain', 'todo', 1),
      ],
      new Map([
        ['ariadne.tasks.filters', JSON.stringify({ priority: 'urgent' })],
      ]),
    );
    await t.view.show();
    expect(tableRows(t.root)).toEqual([]);
    const empty = t.root.querySelector<HTMLElement>('.task-table-empty')!;
    expect(empty.hidden).toBe(false);
    expect(empty.textContent).toBe('No tasks match the filters.');
    const filter = t.root.querySelector<Picker>(
      '[aria-label="Filter by priority"]',
    )!;
    filter.value = 'high';
    filter.dispatchEvent(new Event('change'));
    expect(tableRows(t.root)).toEqual(['High']);
    expect(empty.hidden).toBe(true);
  });
});
