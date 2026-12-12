// @vitest-environment happy-dom
import { DEFAULT_VIEW_SETTINGS } from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import type { Picker } from '../../picker/picker.ts';
import {
  DB,
  FIRST_VIEW,
  MINUTES,
  SERVED,
  setup,
  SOUP,
  STAGE,
  STEW,
  TRIED,
} from '../table/table-test-setup.ts';

afterEach(() => localStorage.clear());

type T = ReturnType<typeof setup>;

const tabs = (t: T) =>
  [...t.section.querySelectorAll<HTMLButtonElement>('[role="tab"]')].map(
    (tab) =>
      `${tab.textContent}${tab.getAttribute('aria-selected') === 'true' ? '*' : ''}`,
  );
const tab = (t: T, name: string) =>
  [...t.section.querySelectorAll<HTMLButtonElement>('[role="tab"]')].find(
    (b) => b.textContent === name,
  )!;
const toggle = (t: T, name: string) =>
  [
    ...t.section.querySelectorAll<HTMLButtonElement>('.db-view-actions button'),
  ].find((b) => b.textContent?.startsWith(name))!;
const panel = (t: T, id: string) =>
  t.section.querySelector<HTMLElement>(`#${id}`)!;
const pick = (root: Element, label: string, value: string, at = 0) => {
  const picker = [...root.querySelectorAll<Picker>(`[aria-label="${label}"]`)][
    at
  ]!;
  picker.value = value;
  picker.dispatchEvent(new Event('change'));
};
const chips = (t: T) =>
  [...t.section.querySelectorAll('.filter-chip')].map((c) => c.textContent);
const typed = async (input: HTMLInputElement, words: string) => {
  input.value = words;
  input.dispatchEvent(new Event('input'));
  await new Promise((resolve) => setTimeout(resolve, 300));
};
const settings = (t: T, at = 0) => t.views.list()[at]!.settings;

describe('views of a database', () => {
  it('starts with one table view and adds, renames and shows another', async () => {
    const t = setup();
    await t.settle();
    expect(tabs(t)).toEqual(['Table*']);
    t.section
      .querySelector<HTMLButtonElement>('[aria-label="New view"]')!
      .click();
    await t.settle();
    const field = t.section.querySelector<HTMLInputElement>('.db-view-rename')!;
    expect(document.activeElement).toBe(field);
    expect(field.value).toBe('Table 2');
    field.value = 'Quick';
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await t.settle();
    expect(tabs(t)).toEqual(['Table', 'Quick*']);
    expect(document.activeElement).toBe(tab(t, 'Quick'));
    // Left shows the view before it.
    t.key(tab(t, 'Quick'), 'ArrowLeft');
    expect(tabs(t)).toEqual(['Table*', 'Quick']);
    expect(t.errors).toEqual([]);
  });

  it('keeps each view’s own filter, sorts and columns', async () => {
    const t = setup();
    await t.settle();
    t.views.changeElsewhere(FIRST_VIEW, {
      ...DEFAULT_VIEW_SETTINGS,
      sorts: [{ property: MINUTES, direction: 'descending' }],
      hidden: [TRIED],
    });
    await t.settle();
    expect(t.titles()).toEqual(['Stew', '🍲Soup']);
    expect(t.headings()).toEqual(['Title', 'Stage', 'Minutes', '']);
    t.shell.commands.run('database.newView');
    await t.settle();
    t.section
      .querySelector<HTMLInputElement>('.db-view-rename')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(t.titles()).toEqual(['🍲Soup', 'Stew']);
    expect(t.headings()).toEqual(['Title', 'Stage', 'Minutes', 'Tried', '']);
    tab(t, 'Table').click();
    expect(t.titles()).toEqual(['Stew', '🍲Soup']);
  });

  it('builds a filter in the Filter menu, with chips that remove it', async () => {
    const t = setup();
    await t.settle();
    toggle(t, 'Filter').click();
    const filter = panel(t, 'db-filter-panel');
    expect(filter.hidden).toBe(false);
    [...filter.querySelectorAll<HTMLButtonElement>('button')]
      .find((b) => b.textContent === 'Add filter')!
      .click();
    pick(filter, 'Property', MINUTES);
    pick(filter, 'Condition', 'greater_than');
    const value = filter.querySelector<HTMLInputElement>('.db-filter-text')!;
    expect(document.activeElement).toBe(
      filter.querySelector('[aria-label="Condition"]'),
    );
    await typed(value, '30');
    expect(t.titles()).toEqual(['Stew']);
    expect(settings(t).filter).toEqual({
      join: 'and',
      items: [{ property: MINUTES, operator: 'greater_than', value: 30 }],
    });
    // Typing went on in the same field: the menu did not redraw under it.
    expect(filter.querySelector('.db-filter-text')).toBe(value);
    expect(chips(t)).toEqual(['Minutes is more than 30']);
    expect(toggle(t, 'Filter').textContent).toBe('Filter1');
    t.section.querySelector<HTMLButtonElement>('.filter-chip')!.click();
    await t.settle();
    expect(t.titles()).toEqual(['🍲Soup', 'Stew']);
    expect(chips(t)).toEqual([]);
  });

  it('joins conditions with Or and in groups', async () => {
    const t = setup();
    await t.settle();
    t.views.changeElsewhere(FIRST_VIEW, {
      ...DEFAULT_VIEW_SETTINGS,
      filter: {
        join: 'or',
        items: [
          { property: MINUTES, operator: 'greater_than', value: 60 },
          {
            join: 'and',
            conditions: [
              { property: STAGE, operator: 'is_not_empty' },
              { property: MINUTES, operator: 'less_than', value: 30 },
            ],
          },
        ],
      },
    });
    await t.settle();
    expect(t.titles()).toEqual(['🍲Soup', 'Stew']);
    toggle(t, 'Filter').click();
    const filter = panel(t, 'db-filter-panel');
    expect(filter.querySelectorAll('.db-filter-group')).toHaveLength(1);
    pick(filter, 'Join filters', 'and');
    await t.settle();
    expect(t.titles()).toEqual([]);
    expect(
      t.section.querySelector('.db-empty:not([hidden])')?.textContent,
    ).toBe('No rows match. Change the filters or the search.');
  });

  it('sorts by several properties from the Sort menu', async () => {
    const t = setup();
    await t.settle();
    toggle(t, 'Sort').click();
    const sort = panel(t, 'db-sort-panel');
    const add = [...sort.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent === 'Add sort',
    )!;
    add.click();
    pick(sort, 'Sort by', MINUTES);
    pick(sort, 'Direction', 'descending');
    expect(t.titles()).toEqual(['Stew', '🍲Soup']);
    add.click();
    expect(settings(t).sorts).toHaveLength(2);
    sort
      .querySelectorAll<HTMLButtonElement>('[aria-label^="Move sort up"]')[1]!
      .click();
    expect(settings(t).sorts.map((s) => s.property)).toEqual([
      'title',
      MINUTES,
    ]);
    expect(toggle(t, 'Sort').textContent).toBe('Sort2');
  });

  it('hides properties, wraps text and orders from the Display menu', async () => {
    const t = setup();
    await t.settle();
    toggle(t, 'Display').click();
    const display = panel(t, 'db-display-panel');
    const tried = [...display.querySelectorAll('label')]
      .find((l) => l.textContent === 'Tried')!
      .querySelector('input')!;
    tried.click();
    expect(t.headings()).toEqual(['Title', 'Stage', 'Minutes', '']);
    expect(document.activeElement?.closest('label')?.textContent).toBe('Tried');
    const wrap = [...display.querySelectorAll('label')]
      .find((l) => l.textContent === 'Wrap long text')!
      .querySelector('input')!;
    wrap.click();
    expect(t.section.querySelector('table')?.dataset.wrap).toBe('true');
    pick(display, 'Ordering', MINUTES);
    pick(display, 'Ordering direction', 'descending');
    expect(t.titles()).toEqual(['Stew', '🍲Soup']);
    expect(settings(t)).toMatchObject({
      hidden: [TRIED],
      wrap: true,
      sorts: [{ property: MINUTES, direction: 'descending' }],
    });
  });

  it('lays the view out as a board, grouped at once, from the Display menu', async () => {
    const t = setup();
    await t.settle();
    toggle(t, 'Display').click();
    pick(panel(t, 'db-display-panel'), 'Layout', 'board');
    expect(settings(t)).toMatchObject({ layout: 'board', groupBy: STAGE });
    const display = panel(t, 'db-display-panel');
    pick(display, 'Sub-grouping', TRIED);
    pick(panel(t, 'db-display-panel'), 'Card size', 'large');
    expect(settings(t)).toMatchObject({
      subGroupBy: TRIED,
      cardSize: 'large',
    });
    pick(panel(t, 'db-display-panel'), 'Layout', 'gallery');
    pick(panel(t, 'db-display-panel'), 'Card cover', 'none');
    expect(settings(t)).toMatchObject({ layout: 'gallery', cover: 'none' });
  });

  it('lays the view out as a calendar by its date, from the Display menu', async () => {
    const t = setup({ dated: true });
    await t.settle();
    toggle(t, 'Display').click();
    pick(panel(t, 'db-display-panel'), 'Layout', 'calendar');
    expect(settings(t)).toMatchObject({ layout: 'calendar', dateBy: SERVED });
    const display = panel(t, 'db-display-panel');
    expect(display.querySelector('[aria-label="Calendar by"]')).not.toBeNull();
    pick(panel(t, 'db-display-panel'), 'Layout', 'timeline');
    expect(settings(t)).toMatchObject({ layout: 'timeline', dateBy: SERVED });
    expect(
      panel(t, 'db-display-panel').querySelector('[aria-label="Timeline by"]'),
    ).not.toBeNull();
  });

  it('moves and hides a column in the view only', async () => {
    const t = setup();
    await t.settle();
    t.cell(SOUP, MINUTES).focus();
    t.shell.commands.run('database.moveColumnLeft');
    expect(t.headings()).toEqual(['Title', 'Minutes', 'Stage', 'Tried', '']);
    expect(t.calls.some((c) => c.method === 'databases.moveProperty')).toBe(
      false,
    );
    t.shell.commands.run('database.hideColumn');
    expect(t.headings()).toEqual(['Title', 'Stage', 'Tried', '']);
    expect(settings(t).hidden).toEqual([MINUTES]);
  });

  it('narrows the rows as you search, and keeps rows being edited', async () => {
    const t = setup();
    await t.settle();
    const search = t.section.querySelector<HTMLInputElement>('.db-search')!;
    await typed(search, 'stew');
    expect(t.titles()).toEqual(['Stew']);
    search.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(t.titles()).toEqual(['🍲Soup', 'Stew']);

    t.views.changeElsewhere(FIRST_VIEW, {
      ...DEFAULT_VIEW_SETTINGS,
      filter: {
        join: 'and',
        items: [{ property: TRIED, operator: 'is', value: false }],
      },
    });
    await t.settle();
    expect(t.titles()).toEqual(['🍲Soup', 'Stew']);
    // Ticking Stew no longer matches, but it stays while it is worked on.
    t.cell(STEW, TRIED).click();
    await t.settle();
    expect(t.values.get(STEW)?.[TRIED]).toBe(true);
    expect(t.titles()).toEqual(['🍲Soup', 'Stew']);
  });

  it('deletes a view with Undo, never the last one', async () => {
    const t = setup();
    await t.settle();
    t.shell.commands.run('database.duplicateView');
    await t.settle();
    expect(tabs(t)).toEqual(['Table', 'Table copy*']);
    t.shell.commands.run('database.deleteView');
    await t.settle();
    expect(tabs(t)).toEqual(['Table*']);
    expect(t.notices.at(-1)?.text).toBe('Deleted view Table copy.');
    expect(t.can('database.deleteView')).toBe(false);
    t.notices.at(-1)?.action?.run();
    await t.settle();
    expect(tabs(t)).toEqual(['Table', 'Table copy*']);
  });

  it('remembers the view each database showed', async () => {
    const t = setup();
    await t.settle();
    t.shell.commands.run('database.duplicateView');
    await t.settle();
    expect(tabs(t)).toEqual(['Table', 'Table copy*']);
    // Away to a row page and back: the same view shows.
    t.shell.current.id = SOUP;
    t.database.render();
    expect(t.section.hidden).toBe(true);
    t.shell.current.id = DB;
    t.database.render();
    await t.settle();
    expect(tabs(t)).toEqual(['Table', 'Table copy*']);
  });

  it('takes footer totals an older build kept in storage into the first view', async () => {
    localStorage.setItem(
      'ariadne.databaseCalculations',
      JSON.stringify({
        '00000000-0000-4000-8000-000000000001': { [MINUTES]: 'sum' },
      }),
    );
    const t = setup();
    await t.settle();
    await t.settle();
    expect(settings(t).calculations).toEqual({ [MINUTES]: 'sum' });
    expect(localStorage.getItem('ariadne.databaseCalculations')).toBe('{}');
  });

  it('shows the next view after deleting one between others', async () => {
    const t = setup();
    await t.settle();
    t.shell.commands.run('database.duplicateView');
    await t.settle();
    t.shell.commands.run('database.duplicateView');
    await t.settle();
    tab(t, 'Table copy').click();
    expect(tabs(t)).toEqual(['Table', 'Table copy*', 'Table copy copy']);
    t.shell.commands.run('database.deleteView');
    await t.settle();
    expect(tabs(t)).toEqual(['Table', 'Table copy copy*']);
    expect(t.notices.map((n) => n.text)).not.toContain(
      'The view shown was deleted elsewhere.',
    );
  });

  it('follows views renamed, moved and deleted in another window', async () => {
    const t = setup();
    await t.settle();
    t.shell.commands.run('database.duplicateView');
    await t.settle();
    const copy = t.views.list()[1]!.id;
    t.views.renameElsewhere(copy, 'Long ones');
    expect(tabs(t)).toEqual(['Table', 'Long ones*']);
    t.views.deleteElsewhere(copy);
    expect(tabs(t)).toEqual(['Table*']);
    expect(t.notices.at(-1)?.text).toBe(
      'The view shown was deleted elsewhere.',
    );
  });

  it('renames with F2 and moves with Ctrl+Shift+Page Down on a tab', async () => {
    const t = setup();
    await t.settle();
    t.shell.commands.run('database.duplicateView');
    await t.settle();
    tab(t, 'Table').click();
    t.key(tab(t, 'Table'), 'PageDown', { ctrlKey: true, shiftKey: true });
    await t.settle();
    expect(tabs(t)).toEqual(['Table copy', 'Table*']);
    t.key(tab(t, 'Table'), 'F2');
    const field = t.section.querySelector<HTMLInputElement>('.db-view-rename')!;
    expect(document.activeElement).toBe(field);
    field.value = 'All';
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
    await t.settle();
    expect(tabs(t)).toEqual(['Table copy', 'All*']);
    expect(t.errors).toEqual([]);
  });
});
