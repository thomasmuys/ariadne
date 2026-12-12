// @vitest-environment happy-dom
import type { SavedViewSettings, Task, TaskLabel } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import type { Picker } from '../picker/picker.ts';
import { FILTERS_KEY } from './task-fields.ts';
import { setup, task } from './tasks-test-setup.ts';

const BUG: TaskLabel = {
  id: '00000000-0000-4000-9000-000000000101',
  name: 'Bug',
  color: 'red',
};

const tasks = (): Task[] => [
  { ...task('Crash', 'todo', 0), priority: 'urgent', labels: [BUG.id] },
  { ...task('Typo', 'todo', 1), priority: 'low', labels: [BUG.id] },
  { ...task('Docs', 'todo', 2), priority: 'urgent' },
];

const filterButton = (root: HTMLElement) =>
  [
    ...root.querySelectorAll<HTMLButtonElement>('.task-filter-group > button'),
  ][0]!;
const panel = (root: HTMLElement) =>
  root.querySelector<HTMLElement>('#task-filter-panel')!;
const chips = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLButtonElement>('.filter-chip')].map(
    (chip) => chip.textContent,
  );
const chip = (root: HTMLElement, text: string) =>
  [...root.querySelectorAll<HTMLButtonElement>('.filter-chip')].find(
    (c) => c.textContent === text,
  )!;
const clear = (root: HTMLElement) =>
  root.querySelector<HTMLButtonElement>('.clear-filters')!;

function pick(root: HTMLElement, name: string, value: string): void {
  const picker = root.querySelector<Picker>(`[aria-label="${name}"]`)!;
  picker.value = value;
  picker.dispatchEvent(new Event('change'));
}

/** Waits out the view's pause before it lists the tasks again. */
async function refreshed(t: { settle(): Promise<unknown> }): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, 150));
  await t.settle();
}

describe('the Filter button', () => {
  it('holds every filter in one popover, with no filter menus in the toolbar', async () => {
    const t = setup(tasks());
    await t.view.show();
    const toggle = filterButton(t.root);
    expect(toggle.textContent).toBe('Filter');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(panel(t.root).hidden).toBe(true);
    // The filter menus sit only in the popover, the order in Display's.
    const outside = [
      ...t.root.querySelectorAll<Picker>('.task-filters .picker'),
    ].filter((picker) => !panel(t.root).contains(picker));
    expect(outside.map((p) => p.getAttribute('aria-label'))).toEqual([
      'Grouping',
      'Ordering',
    ]);
    expect(
      outside.every((p) => p.closest('#task-display-panel') !== null),
    ).toBe(true);

    toggle.focus();
    toggle.click();
    expect(panel(t.root).hidden).toBe(false);
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    const names = [
      ...panel(t.root).querySelectorAll<HTMLElement>('.task-filter-row'),
    ]
      .filter((row) => !row.hidden)
      .map((row) => row.querySelector('.task-filter-name')!.textContent);
    // Custom field only shows once the project has fields.
    expect(names).toEqual(['Priority', 'Due date', 'Label', 'Epic', 'Sprint']);
    panel(t.root).querySelector<Picker>('.picker')!.focus();
    panel(t.root).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(panel(t.root).hidden).toBe(true);
    expect(document.activeElement).toBe(toggle);
  });

  it('shows filters in use as chips that each remove their filter', async () => {
    const t = setup(tasks());
    t.setLabels([BUG]);
    await t.view.show();
    expect(chips(t.root)).toEqual([]);
    expect(clear(t.root).hidden).toBe(true);

    pick(t.root, 'Filter by priority', 'urgent');
    pick(t.root, 'Filter by label', BUG.id);
    pick(t.root, 'Filter by due date', 'none');
    expect(chips(t.root)).toEqual([
      'Priority: Urgent',
      'No due date',
      'Label: Bug',
    ]);
    expect(t.rows('todo')).toEqual(['Crash']);
    const toggle = filterButton(t.root);
    expect(toggle.textContent).toBe('Filter3');
    expect(toggle.getAttribute('aria-description')).toBe('3 filters on');
    expect(chip(t.root, 'Label: Bug').getAttribute('aria-label')).toBe(
      'Remove filter Label: Bug',
    );

    chip(t.root, 'Priority: Urgent').focus();
    chip(t.root, 'Priority: Urgent').click();
    expect(chips(t.root)).toEqual(['No due date', 'Label: Bug']);
    expect(t.rows('todo')).toEqual(['Crash', 'Typo']);
    expect(
      t.root.querySelector<Picker>('[aria-label="Filter by priority"]')!.value,
    ).toBe('any');
    // The keyboard moves on to the chip now in its place.
    expect(document.activeElement).toBe(chip(t.root, 'No due date'));

    clear(t.root).click();
    expect(chips(t.root)).toEqual([]);
    expect(clear(t.root).hidden).toBe(true);
    expect(toggle.textContent).toBe('Filter');
    expect(toggle.hasAttribute('aria-description')).toBe(false);
    expect(t.rows('todo')).toEqual(['Crash', 'Typo', 'Docs']);
    expect(document.activeElement).toBe(toggle);
  });

  it('keeps a focused chip in place when the view redraws', async () => {
    const t = setup(tasks());
    await t.view.show();
    pick(t.root, 'Filter by priority', 'urgent');
    const before = chip(t.root, 'Priority: Urgent');
    before.focus();
    pick(t.root, 'Ordering', 'priority');
    expect(chip(t.root, 'Priority: Urgent')).toBe(before);
    expect(document.activeElement).toBe(before);
  });

  it('changes a chip in place when a host event changes it', async () => {
    const stored = new Map([
      [FILTERS_KEY, JSON.stringify({ label: BUG.id, priority: 'urgent' })],
    ]);
    const t = setup(tasks(), stored);
    t.setLabels([BUG]);
    await t.view.show();
    expect(chips(t.root)).toEqual(['Priority: Urgent', 'Label: Bug']);

    // A host event renames the label under the focused chip: it stays.
    const focused = chip(t.root, 'Label: Bug');
    focused.focus();
    t.setLabels([{ ...BUG, name: 'Defect' }]);
    t.emit({
      type: 'event',
      event: 'tasks.changed',
      data: { version: 1, trash: false },
    });
    await refreshed(t);
    expect(chips(t.root)).toEqual(['Priority: Urgent', 'Label: Defect']);
    expect(chip(t.root, 'Label: Defect')).toBe(focused);
    expect(document.activeElement).toBe(focused);

    // The label goes: so does its chip, and the keyboard moves to the one left.
    t.setLabels([]);
    t.emit({
      type: 'event',
      event: 'tasks.changed',
      data: { version: 1, trash: false },
    });
    await refreshed(t);
    expect(chips(t.root)).toEqual(['Priority: Urgent']);
    expect(document.activeElement).toBe(chip(t.root, 'Priority: Urgent'));
  });

  it('restores a saved view as its chips', async () => {
    const settings: SavedViewSettings = {
      layout: 'list',
      filters: {
        priority: 'urgent',
        due: 'any',
        label: 'any',
        epic: 'any',
        sprint: 'none',
        field: 'any',
        sort: 'manual',
        group: 'none',
      },
      table: { order: ['key', 'title'], hidden: [] },
    };
    const t = setup(tasks());
    t.setSavedViews([
      {
        id: '00000000-0000-4000-e000-000000000001',
        projectId: null,
        name: 'Urgent',
        settings,
      },
    ]);
    await t.view.show();
    [...t.root.querySelectorAll<HTMLButtonElement>('[role="tab"]')]
      .find((tab) => tab.textContent.startsWith('Urgent'))!
      .click();
    expect(chips(t.root)).toEqual(['Priority: Urgent', 'Backlog']);
    expect(t.rows('todo')).toEqual(['Crash', 'Docs']);
  });
});
