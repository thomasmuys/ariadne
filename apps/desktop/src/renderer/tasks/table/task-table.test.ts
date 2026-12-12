// @vitest-environment happy-dom
import type { CustomField, Task } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { TABLE_KEY } from '../table-settings.ts';
import { LAYOUT_KEY } from '../tasks-context.ts';
import { setup, task } from '../tasks-test-setup.ts';

type Harness = ReturnType<typeof setup>;

const TODAY = '2026-12-09';
const PROJECT = '00000000-0000-4000-c000-00000000000a';
const OTHER = '00000000-0000-4000-c000-00000000000b';
const ENGINE: CustomField = {
  id: '00000000-0000-4000-b000-000000000001',
  projectId: PROJECT,
  name: 'Engine',
  type: 'choice',
  choices: [
    { id: '00000000-0000-4000-d000-000000000001', name: 'Unity' },
    { id: '00000000-0000-4000-d000-000000000002', name: 'Godot' },
  ],
};

function tableSetup(initial: Task[], stored = new Map<string, string>()) {
  if (!stored.has(LAYOUT_KEY)) stored.set(LAYOUT_KEY, 'table');
  return setup(initial, stored, { today: () => TODAY });
}

const grid = (t: Harness) =>
  t.root.querySelector<HTMLElement>('.task-db-table')!;
const headings = (t: Harness) =>
  [...grid(t).querySelectorAll<HTMLElement>('thead th[data-column]')].map(
    (th) => th.dataset.column,
  );
const titles = (t: Harness) =>
  [...grid(t).querySelectorAll<HTMLElement>('tbody .db-title')].map(
    (cell) => cell.textContent,
  );
const cell = (t: Harness, id: string, column: string) =>
  grid(t).querySelector<HTMLButtonElement>(
    `tr[data-id="${id}"] .db-cell[data-column="${column}"]`,
  )!;
const label = (t: Harness, id: string, column: string) =>
  cell(t, id, column).getAttribute('aria-label');
const key = (target: Element, name: string, init: KeyboardEventInit = {}) =>
  target.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: name,
      bubbles: true,
      cancelable: true,
      ...init,
    }),
  );
/** Picks the option named `name` in the open option menu. */
function choose(name: string): void {
  const option = [
    ...document.querySelectorAll<HTMLElement>('.choice-menu-item'),
  ].find((item) => item.textContent?.includes(name));
  option!.click();
}
/** Opens column `id`'s menu and presses its action `name`. */
function columnAction(t: Harness, id: string, name: string): void {
  grid(t)
    .querySelector<HTMLButtonElement>(`.db-heading[data-column="${id}"]`)!
    .click();
  const action = [
    ...document.querySelectorAll<HTMLButtonElement>('.property-menu-item'),
  ].find((item) => item.textContent === name);
  action!.click();
}

describe('task table', () => {
  it('shows the built-in columns and the tasks in board order, values as the database shows them', async () => {
    const late = { ...task('Late', 'todo', 1), dueDate: '2026-12-20' };
    const soon = {
      ...task('Soon', 'doing', 0),
      dueDate: '2026-12-10',
      priority: 'high' as const,
    };
    const t = tableSetup([task('Undated', 'todo', 0), late, soon]);
    await t.view.show();
    expect(t.root.dataset.layout).toBe('table');
    expect(headings(t)).toEqual([
      'title',
      'key',
      'status',
      'priority',
      'due',
      'labels',
      'type',
      'epic',
      'progress',
    ]);
    expect(titles(t)).toEqual(['Undated', 'Late', 'Soon']);
    expect(label(t, soon.id, 'status')).toBe('Status: Doing');
    expect(label(t, soon.id, 'priority')).toBe('Priority: High');
    expect(label(t, late.id, 'key')).toBe(`Key: ${late.key}`);
    expect(grid(t).querySelector('caption')!.textContent).toBe('3 rows');
    expect(t.errors).toEqual([]);
  });

  it('sorts from a column menu, keeps the sort, and the board ignores it', async () => {
    const stored = new Map<string, string>();
    const t = tableSetup(
      [
        task('Undated', 'todo', 0),
        { ...task('Late', 'todo', 1), dueDate: '2026-12-20' },
        { ...task('Soon', 'doing', 0), dueDate: '2026-12-10' },
      ],
      stored,
    );
    await t.view.show();
    columnAction(t, 'due', 'Sort descending');
    expect(titles(t)).toEqual(['Late', 'Soon', 'Undated']);
    columnAction(t, 'due', 'Sort ascending');
    expect(titles(t)).toEqual(['Soon', 'Late', 'Undated']);
    expect(JSON.parse(stored.get(TABLE_KEY)!).sorts).toEqual([
      { property: 'due', direction: 'ascending' },
    ]);

    t.root.querySelector<HTMLButtonElement>('[data-layout="board"]')!.click();
    expect(grid(t).hidden).toBe(true);
    expect(t.cards('todo')).toEqual(['Undated', 'Late']);
    t.root.querySelector<HTMLButtonElement>('[data-layout="table"]')!.click();

    const again = setup([], stored);
    await again.view.show();
    expect(again.root.dataset.layout).toBe('table');
  });

  it('takes a sort off with Remove sort, back to board order', async () => {
    const stored = new Map<string, string>();
    const t = tableSetup(
      [
        task('Undated', 'todo', 0),
        { ...task('Late', 'todo', 1), dueDate: '2026-12-20' },
        { ...task('Soon', 'doing', 0), dueDate: '2026-12-10' },
      ],
      stored,
    );
    await t.view.show();
    columnAction(t, 'due', 'Sort descending');
    expect(titles(t)).toEqual(['Late', 'Soon', 'Undated']);
    // Only the sorted column offers it.
    grid(t)
      .querySelector<HTMLButtonElement>('.db-heading[data-column="status"]')!
      .click();
    expect(
      [...document.querySelectorAll('.property-menu-item')].map(
        (item) => item.textContent,
      ),
    ).not.toContain('Remove sort');
    document
      .querySelector('.property-menu')!
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    columnAction(t, 'due', 'Remove sort');
    expect(titles(t)).toEqual(['Undated', 'Late', 'Soon']);
    expect(
      grid(t).querySelector('th[data-column="due"]')!.getAttribute('aria-sort'),
    ).toBe('none');
    expect(JSON.parse(stored.get(TABLE_KEY)!).sorts).toEqual([]);
  });

  it('closes an open column menu when the view is left, and draws again', async () => {
    const t = tableSetup([task('A', 'todo', 0)]);
    await t.view.show();
    grid(t)
      .querySelector<HTMLButtonElement>('.db-heading[data-column="status"]')!
      .click();
    expect(document.querySelector('.property-menu')).not.toBeNull();
    t.view.hide();
    expect(document.querySelector('.property-menu')).toBeNull();
    await t.view.show();
    expect(titles(t)).toEqual(['A']);
  });

  it('says why nothing changes while Ariadne is away', async () => {
    const a = task('A', 'todo', 0);
    const t = tableSetup([a]);
    await t.view.show();
    t.view.setConnected(false);
    const title = cell(t, a.id, 'title');
    title.focus();
    key(title, 'F2');
    expect(grid(t).querySelector('.property-field')).toBeNull();
    expect(t.root.querySelector('[role="status"]')!.textContent).toBe(
      'Changes wait until Ariadne is back.',
    );
    // All tasks has no project to add a property to.
    expect(grid(t).querySelector<HTMLElement>('.db-add-property')!.hidden).toBe(
      true,
    );
  });

  it('sets a status, a priority and labels with the option menu', async () => {
    const loose = task('Menu music', 'todo', 0);
    const t = tableSetup([loose]);
    t.setLabels([{ id: ENGINE.choices[0]!.id, name: 'Audio', color: 'blue' }]);
    await t.view.show();

    cell(t, loose.id, 'status').click();
    choose('Done');
    await t.settle();
    expect(t.calls.find((c) => c.method === 'tasks.move')).toMatchObject({
      params: { id: loose.id, status: 'done' },
    });

    cell(t, loose.id, 'priority').click();
    // Ariadne's own options: nothing new can be made here.
    const field =
      document.querySelector<HTMLInputElement>('.choice-menu-field')!;
    expect(field.placeholder).toBe('Find an option');
    choose('Urgent');
    await t.settle();
    expect(label(t, loose.id, 'priority')).toBe('Priority: Urgent');
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.setFields',
      params: { id: loose.id, priority: 'urgent' },
    });

    cell(t, loose.id, 'labels').click();
    choose('Audio');
    await t.settle();
    expect(
      t.calls.filter((c) => c.method === 'tasks.setFields').at(-1),
    ).toMatchObject({ params: { labels: [ENGINE.choices[0]!.id] } });
    // A new label is made from the menu, as on a row's multi-select.
    const labels =
      document.querySelector<HTMLInputElement>('.choice-menu-field')!;
    labels.value = 'Combat';
    labels.dispatchEvent(new Event('input'));
    key(labels, 'Enter');
    await t.settle();
    expect(t.calls.some((c) => c.method === 'taskLabels.create')).toBe(true);
  });

  it('renames with F2, opens with Enter, and clears a due day with Undo', async () => {
    const dated = { ...task('Menu music', 'todo', 0), dueDate: '2026-12-20' };
    const notices: string[] = [];
    let undo: (() => void) | undefined;
    const t = setup([dated], new Map([[LAYOUT_KEY, 'table']]), {
      today: () => TODAY,
      trash: {
        notify: (text: string, action?: { run(): void }) => {
          notices.push(text);
          undo = action?.run;
        },
      } as never,
    });
    await t.view.show();

    const title = cell(t, dated.id, 'title');
    title.focus();
    key(title, 'F2');
    const input = grid(t).querySelector<HTMLInputElement>('.property-field')!;
    input.value = 'Menu theme';
    key(input, 'Enter');
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.rename',
      params: { id: dated.id, title: 'Menu theme' },
    });
    expect(titles(t)).toEqual(['Menu theme']);

    const due = cell(t, dated.id, 'due');
    due.focus();
    key(due, 'Delete');
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.setFields',
      params: { id: dated.id, dueDate: null },
    });
    expect(notices).toContain('Due cleared.');
    undo?.();
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.setFields',
      params: { dueDate: '2026-12-20' },
    });

    // The status can't be cleared: every task has one.
    const status = cell(t, dated.id, 'status');
    status.focus();
    key(status, 'Delete');
    await t.settle();
    expect(t.calls.at(-1)?.method).toBe('tasks.setFields');

    const again = cell(t, dated.id, 'title');
    again.focus();
    key(again, 'Enter');
    await t.settle();
    expect(t.root.querySelector<HTMLElement>('.task-detail')!.hidden).toBe(
      false,
    );
  });

  it('keeps built-in columns built in, and hides and shows columns from the Display menu', async () => {
    const stored = new Map<string, string>();
    const t = tableSetup([task('A', 'todo', 0)], stored);
    await t.view.show();
    grid(t)
      .querySelector<HTMLButtonElement>('.db-heading[data-column="status"]')!
      .click();
    const menu = document.querySelector<HTMLElement>('.property-menu')!;
    const items = [...menu.querySelectorAll('.property-menu-item')].map(
      (item) => item.textContent,
    );
    expect(items).not.toContain('Delete');
    expect(items).not.toContain('Duplicate');
    expect(
      menu.querySelector<HTMLInputElement>('.property-menu-name')!.readOnly,
    ).toBe(true);
    [...menu.querySelectorAll<HTMLButtonElement>('.property-menu-item')]
      .find((item) => item.textContent === 'Hide in view')!
      .click();
    expect(headings(t)).not.toContain('status');

    // The Display menu shows it again, and Sprint with it.
    const display = t.root.querySelector<HTMLElement>('.task-display')!;
    expect(display.hidden).toBe(false);
    const box = (id: string) =>
      display.querySelector<HTMLInputElement>(`[data-focus-key="show-${id}"]`)!;
    expect(box('status').checked).toBe(false);
    box('status').checked = true;
    box('status').dispatchEvent(new Event('change'));
    box('sprint').checked = true;
    box('sprint').dispatchEvent(new Event('change'));
    expect(headings(t)).toContain('status');
    expect(headings(t)).toContain('sprint');
    expect(JSON.parse(stored.get(TABLE_KEY)!).hidden).toEqual([
      'created',
      'updated',
    ]);
  });

  it("shows a project's task properties, and leaves another project's blank", async () => {
    const inA = { ...task('In A', 'todo', 0), projectId: PROJECT };
    const inB = { ...task('In B', 'todo', 1), projectId: OTHER };
    const t = tableSetup([inA, inB]);
    t.setFields([ENGINE]);
    await t.view.show();
    expect(headings(t)).toContain(ENGINE.id);
    expect(cell(t, inB.id, ENGINE.id).dataset.absent).toBe('true');
    cell(t, inB.id, ENGINE.id).click();
    expect(document.querySelector('.choice-menu')).toBeNull();

    cell(t, inA.id, ENGINE.id).click();
    choose('Godot');
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.setFields',
      params: {
        id: inA.id,
        fieldValues: { [ENGINE.id]: ENGINE.choices[1]!.id },
      },
    });
    expect(label(t, inA.id, ENGINE.id)).toBe('Engine: Godot');

    // Its column menu renames it, as a database's does.
    grid(t)
      .querySelector<HTMLButtonElement>(
        `.db-heading[data-column="${ENGINE.id}"]`,
      )!
      .click();
    const name = document.querySelector<HTMLInputElement>(
      '.property-menu-name',
    )!;
    expect(name.readOnly).toBe(false);
    name.value = 'Game engine';
    key(name, 'Enter');
    await t.settle();
    expect(
      t.calls.find((c) => c.method === 'databases.changeProperty'),
    ).toMatchObject({ params: { propertyId: ENGINE.id, name: 'Game engine' } });
  });

  it("draws another project's properties next to each other as one blank cell", async () => {
    const inA = { ...task('In A', 'todo', 0), projectId: PROJECT };
    const inB = { ...task('In B', 'todo', 1), projectId: OTHER };
    const NOTES = {
      ...ENGINE,
      id: '00000000-0000-4000-b000-000000000002',
      name: 'Notes',
      type: 'text' as const,
      choices: [],
    };
    const t = tableSetup([inA, inB]);
    t.setFields([ENGINE, NOTES]);
    await t.view.show();
    const row = grid(t).querySelector(`tr[data-id="${inB.id}"]`)!;
    const blank = row.querySelector<HTMLButtonElement>('.db-cell[data-run]')!;
    expect(blank.dataset.run).toBe(`${ENGINE.id} ${NOTES.id}`);
    expect(blank.closest('td')!.colSpan).toBe(2);
    expect(blank.getAttribute('aria-label')).toBe(
      'Engine, Notes: not in this project',
    );
    // Its own project's row keeps a cell per property.
    expect(cell(t, inA.id, NOTES.id).dataset.run).toBeUndefined();

    // The arrows step over the blank run as one cell.
    const before = cell(t, inB.id, 'progress');
    before.focus();
    key(before, 'ArrowRight');
    expect(document.activeElement).toBe(blank);
    key(blank, 'ArrowLeft');
    expect(document.activeElement).toBe(cell(t, inB.id, 'progress'));
  });

  it("puts a task in an epic, but leaves a subtask's epic to its parent", async () => {
    const epic = { ...task('Combat', 'doing', 0), kind: 'epic' as const };
    const hit = { ...task('Hit boxes', 'todo', 0), parentId: epic.id };
    const draw = { ...task('Draw boxes', 'todo', 1), parentId: hit.id };
    const loose = task('Menu music', 'todo', 2);
    const t = tableSetup([epic, hit, draw, loose]);
    await t.view.show();
    expect(label(t, draw.id, 'epic')).toBe('Epic: Combat');
    expect(label(t, epic.id, 'progress')).toBe('Progress: 0%');

    cell(t, draw.id, 'epic').click();
    expect(document.querySelector('.choice-menu')).toBeNull();

    cell(t, loose.id, 'epic').click();
    choose('Combat');
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({
      method: 'tasks.setFields',
      params: { id: loose.id, parentId: epic.id },
    });
  });

  it("picks rows with their boxes and the tasks' own bar", async () => {
    const a = task('A', 'todo', 0);
    const b = task('B', 'todo', 1);
    const t = tableSetup([a, b]);
    await t.view.show();
    grid(t)
      .querySelector<HTMLInputElement>(`tr[data-id="${a.id}"] .db-select-box`)!
      .click();
    expect(t.root.querySelector<HTMLElement>('.task-bulk-bar')!.hidden).toBe(
      false,
    );
    const second = cell(t, b.id, 'priority');
    second.focus();
    key(second, 'x');
    expect(
      grid(t)
        .querySelector(`tr[data-id="${b.id}"]`)!
        .getAttribute('aria-selected'),
    ).toBe('true');
    key(second, 'Escape');
    expect(grid(t).querySelectorAll('tr[aria-selected="true"]')).toHaveLength(
      0,
    );
  });

  it('adds a task from New task, its title ready to type', async () => {
    const t = tableSetup([]);
    await t.view.show();
    grid(t).querySelector<HTMLButtonElement>('.db-new-row')!.click();
    await t.settle();
    expect(t.calls.at(-1)).toMatchObject({ method: 'tasks.create' });
    const input = grid(t).querySelector<HTMLInputElement>('.property-field')!;
    expect(document.activeElement).toBe(input);
  });
});
