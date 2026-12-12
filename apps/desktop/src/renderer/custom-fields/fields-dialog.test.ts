// @vitest-environment happy-dom
import type { Project, Task } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import type { Picker } from '../picker/picker.ts';
import { FILTERS_KEY } from '../tasks/task-fields.ts';
import { LAYOUT_KEY } from '../tasks/tasks-context.ts';
import { setup, task } from '../tasks/tasks-test-setup.ts';

const GAME = '00000000-0000-4000-c000-000000000001';
const SITE = '00000000-0000-4000-c000-000000000002';
const project = (id: string, name: string): Project => ({
  id,
  name,
  icon: '',
  color: null,
  pinned: false,
  position: 0,
  folders: [],
  ai: null,
  identityId: null,
  cloudRuns: false,
  codexCloudRuns: false,
  archivedAt: null,
  createdAt: '2026-12-09T00:00:00.000Z',
  updatedAt: '2026-12-09T00:00:00.000Z',
});
const inGame = (t: Task): Task => ({ ...t, projectId: GAME });

/** The game's task table with three tasks, and the fields dialog. */
async function gameTable(stored = new Map<string, string>()) {
  stored.set(LAYOUT_KEY, 'table');
  const tasks = [
    inGame(task('Port shaders', 'todo', 0)),
    inGame(task('Menus', 'todo', 1)),
    inGame(task('Physics', 'todo', 2)),
    { ...task('Landing page', 'todo', 3), projectId: SITE },
  ];
  const t = setup(tasks, stored, {
    projects: () => [project(GAME, 'Game'), project(SITE, 'Website')],
  });
  t.view.setProject(GAME);
  await t.view.show();
  const dialog = t.root.querySelector<HTMLElement>('.fields-backdrop')!;
  const opener = [...t.root.querySelectorAll('button')].find(
    (b) => b.textContent === 'Fields',
  )!;
  const input = (selector: string) =>
    dialog.querySelector<HTMLInputElement>(selector)!;
  return { ...t, tasks, dialog, opener, input };
}

const change = (element: HTMLElement) =>
  element.dispatchEvent(new Event('change', { bubbles: true }));

describe('custom fields in the task view', () => {
  it('adds an Engine field, sets it on three tasks and filters the table to Godot', async () => {
    const t = await gameTable();
    t.opener.click();
    expect(t.dialog.hidden).toBe(false);
    expect(t.dialog.querySelector<Picker>('.fields-project')!.value).toBe(GAME);
    t.input('.field-new-name').value = 'Engine';
    t.input('.field-new-choices').value = 'Unity, Godot, ';
    t.dialog.querySelector('form')!.requestSubmit();
    await t.settle();
    await t.settle();
    expect(
      t.calls.find((c) => c.method === 'customFields.create')?.params,
    ).toEqual({
      projectId: GAME,
      name: 'Engine',
      type: 'choice',
      choices: ['Unity', 'Godot'],
    });
    expect(
      [
        ...t.dialog.querySelectorAll<HTMLInputElement>('.field-choice input'),
      ].map((i) => i.value),
    ).toEqual(['Unity', 'Godot']);
    [...t.dialog.querySelectorAll('button')]
      .find((b) => b.textContent === 'Done')!
      .click();
    expect(t.dialog.hidden).toBe(true);

    // A column per field in the table, edited in place.
    const header = t.root.querySelector('th[data-column^="field:"]');
    expect(header?.textContent).toBe('Engine');
    // Each value shows as plain text until used; then it is a menu.
    const cells = [
      ...t.root.querySelectorAll<HTMLTableCellElement>(
        'td[data-column^="field:"]',
      ),
    ].map((td) => {
      const shown = td.querySelector<HTMLButtonElement>('.task-field-cell')!;
      expect(shown.textContent).toBe('—');
      shown.focus();
      const picker = td.querySelector<Picker>('.picker')!;
      expect(document.activeElement).toBe(picker);
      return picker;
    });
    expect(cells).toHaveLength(3);
    const picks = ['Godot', 'Unity', 'Godot'];
    cells.forEach((cell, i) => {
      const option = [...cell.choices].find((o) => o.text === picks[i])!;
      cell.value = option.value;
      change(cell);
    });
    // Redraws wait while the last menu has focus.
    cells.at(-1)!.blur();
    await t.settle();
    await t.settle();
    expect(t.calls.filter((c) => c.method === 'tasks.setFields')).toHaveLength(
      3,
    );
    // Drawn again, the values show as text.
    expect(
      [
        ...t.root.querySelectorAll(
          'td[data-column^="field:"] .task-field-cell',
        ),
      ].map((cell) => cell.textContent),
    ).toEqual(['Godot', 'Unity', 'Godot']);

    const filter = t.root.querySelector<Picker>(
      '[aria-label="Filter by custom field"]',
    )!;
    expect([...filter.choices].map((o) => o.text)).toEqual([
      'Any field',
      'Engine: Unity',
      'Engine: Godot',
      'Engine: empty',
    ]);
    filter.value = [...filter.choices].find(
      (o) => o.text === 'Engine: Godot',
    )!.value;
    change(filter);
    const rows = [
      ...t.root.querySelectorAll<HTMLTextAreaElement>(
        '.task-table tbody .task-title',
      ),
    ].map((title) => title.value);
    expect(rows).toEqual(['Port shaders', 'Physics']);
    expect(JSON.parse(t.stored.get(FILTERS_KEY)!)).toMatchObject({
      field: filter.value,
    });
    expect(t.errors).toEqual([]);
  });

  it('fills in a property on the open task through its property block (#1162)', async () => {
    const t = await gameTable();
    const points = '00000000-0000-4000-b000-000000000001';
    t.setFields([
      {
        id: points,
        projectId: GAME,
        name: 'Points',
        type: 'number',
        choices: [],
      },
    ]);
    await t.view.refresh();
    await t.view.show(t.tasks[0]!.id);
    await t.settle();
    const block = t.root.querySelector<HTMLElement>(
      '.task-detail .task-properties',
    )!;
    expect(block.hidden).toBe(false);
    // Empty, it folds away until asked for.
    block.querySelector<HTMLButtonElement>('.property-fold')!.click();
    block.querySelector<HTMLElement>(`[data-property="${points}"]`)!.click();
    const field = block.querySelector<HTMLInputElement>('.property-field')!;
    field.value = '5';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    field.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }),
    );
    await t.settle();
    expect(
      t.calls.find((c) => c.method === 'databases.setValue')?.params,
    ).toEqual({ rowId: t.tasks[0]!.id, propertyId: points, value: 5 });

    // Ctrl+K reaches the block; while the host is away it can't change it.
    const ids = () => t.view.commands().map((c) => c.id);
    expect(ids()).toContain('tasks.addProperty');
    const add = () =>
      t.view.commands().find((c) => c.id === 'tasks.addProperty')!;
    expect(add().enabled?.()).toBe(true);
    t.view.setConnected(false);
    expect(add().enabled?.()).toBe(false);
    expect(
      block.querySelector('.property-add')!.getAttribute('aria-disabled'),
    ).toBe('true');
    t.view.setConnected(true);
  });

  it('sorts the list by a field and drops a filter whose field was deleted', async () => {
    const stored = new Map<string, string>();
    const t = await gameTable(stored);
    t.opener.click();
    t.input('.field-new-name').value = 'Engine';
    t.input('.field-new-choices').value = 'Unity, Godot';
    t.dialog.querySelector('form')!.requestSubmit();
    await t.settle();
    await t.settle();
    const sort = t.root.querySelector<Picker>('[aria-label="Ordering"]')!;
    expect([...sort.choices].map((o) => o.text).at(-1)).toBe('Engine');
    const filter = t.root.querySelector<Picker>(
      '[aria-label="Filter by custom field"]',
    )!;
    filter.value = filter.choices[2]!.value;
    change(filter);

    const remove = [...t.dialog.querySelectorAll('button')].find((b) =>
      b.getAttribute('aria-label')?.startsWith('Delete Engine'),
    )!;
    remove.click();
    remove.click();
    await t.settle();
    await t.settle();
    expect(JSON.parse(stored.get(FILTERS_KEY)!)).toMatchObject({
      field: 'any',
    });
    expect(filter.hidden).toBe(true);
  });

  it('adds two choices quickly without losing the first, and renames one', async () => {
    const t = await gameTable();
    t.opener.click();
    t.input('.field-new-name').value = 'Engine';
    t.input('.field-new-choices').value = 'Unity';
    t.dialog.querySelector('form')!.requestSubmit();
    await t.settle();
    await t.settle();
    const add = t.input('.field-add-choice');
    for (const name of ['Godot', 'Bevy']) {
      add.value = name;
      add.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    }
    for (let i = 0; i < 6; i += 1) await t.settle();
    const choices = () =>
      [
        ...t.dialog.querySelectorAll<HTMLInputElement>('.field-choice input'),
      ].map((i) => i.value);
    expect(choices()).toEqual(['Unity', 'Godot', 'Bevy']);

    const unity = t.input('.field-choice input');
    unity.focus();
    unity.value = 'Unity 6';
    unity.dispatchEvent(new Event('input'));
    unity.blur();
    for (let i = 0; i < 4; i += 1) await t.settle();
    expect(choices()).toEqual(['Unity 6', 'Godot', 'Bevy']);
    expect(t.errors).toEqual([]);
  });

  it('keeps typing in another row when a save lands, and drops unreadable numbers', async () => {
    const t = await gameTable();
    t.setFields([
      {
        id: '00000000-0000-4000-b000-000000000001',
        projectId: GAME,
        name: 'Points',
        type: 'number',
        choices: [],
      },
    ]);
    await t.view.refresh();
    t.opener.click();
    t.input('.field-new-name').value = 'Notes';
    t.dialog.querySelector<Picker>('.field-new-type')!.value = 'text';
    const name = t.input('.field-name');
    name.value = 'Poin';
    name.dispatchEvent(new Event('input'));
    t.dialog.querySelector('form')!.requestSubmit();
    await t.settle();
    await t.settle();
    // The half-typed name survives the new field's arrival.
    expect(t.input('.field-name').value).toBe('Poin');

    [...t.dialog.querySelectorAll('button')]
      .find((b) => b.textContent === 'Done')!
      .click();
    t.root
      .querySelector<HTMLElement>(
        `.task-field-cell[data-focus-key="${t.tasks[0]!.id}:field:00000000-0000-4000-b000-000000000001"]`,
      )!
      .click();
    const points = t.root.querySelector<HTMLInputElement>(
      '.task-field-value[data-type="number"]',
    )!;
    points.focus();
    Object.defineProperty(points, 'validity', { value: { badInput: true } });
    points.blur();
    await t.settle();
    expect(t.calls.some((c) => c.method === 'tasks.setFields')).toBe(false);
  });
});
