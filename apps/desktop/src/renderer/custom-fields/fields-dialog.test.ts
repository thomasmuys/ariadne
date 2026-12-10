// @vitest-environment happy-dom
import type { Project, Task } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { FILTERS_KEY } from '../task-fields.ts';
import { LAYOUT_KEY } from '../tasks-context.ts';
import { setup, task } from '../tasks-test-setup.ts';

const GAME = '00000000-0000-4000-c000-000000000001';
const SITE = '00000000-0000-4000-c000-000000000002';
const project = (id: string, name: string): Project => ({
  id,
  name,
  icon: '',
  position: 0,
  folders: [],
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
    expect(
      t.dialog.querySelector<HTMLSelectElement>('.fields-project')!.value,
    ).toBe(GAME);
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
    const cells = [
      ...t.root.querySelectorAll<HTMLSelectElement>(
        'td[data-column^="field:"] select',
      ),
    ];
    expect(cells).toHaveLength(3);
    const picks = ['Godot', 'Unity', 'Godot'];
    cells.forEach((cell, i) => {
      const option = [...cell.options].find((o) => o.text === picks[i])!;
      cell.value = option.value;
      change(cell);
    });
    await t.settle();
    await t.settle();
    expect(t.calls.filter((c) => c.method === 'tasks.setFields')).toHaveLength(
      3,
    );

    const filter = t.root.querySelector<HTMLSelectElement>(
      'select[aria-label="Filter by custom field"]',
    )!;
    expect([...filter.options].map((o) => o.text)).toEqual([
      'Any field',
      'Engine: Unity',
      'Engine: Godot',
      'Engine: empty',
    ]);
    filter.value = [...filter.options].find(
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

  it('fills in text, numbers and days on the open task, saving when left', async () => {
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
    await t.view.show(t.tasks[0]!.id);
    const points = t.root.querySelector<HTMLInputElement>(
      '.task-detail .task-field-value',
    )!;
    expect(points.getAttribute('aria-label')).toBe(`${t.tasks[0]!.key} Points`);
    points.focus();
    points.value = '5';
    points.dispatchEvent(new Event('input'));
    expect(t.calls.some((c) => c.method === 'tasks.setFields')).toBe(false);
    points.blur();
    await t.settle();
    expect(t.calls.find((c) => c.method === 'tasks.setFields')?.params).toEqual(
      {
        id: t.tasks[0]!.id,
        fieldValues: { '00000000-0000-4000-b000-000000000001': 5 },
      },
    );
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
    const sort = t.root.querySelector<HTMLSelectElement>(
      'select[aria-label="Sort by"]',
    )!;
    expect([...sort.options].map((o) => o.text).at(-1)).toBe('Engine');
    const filter = t.root.querySelector<HTMLSelectElement>(
      'select[aria-label="Filter by custom field"]',
    )!;
    filter.value = filter.options[2]!.value;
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
});
