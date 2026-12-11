// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import {
  COOKING,
  MINUTES,
  setup,
  SOUP,
  STAGE,
  STEW,
  TRIED,
} from './table-test-setup.ts';

/* Picking many rows of a database's table and changing them all (#998). */

afterEach(() => {
  localStorage.clear();
});

/** The table with its helpers for the selection and its bar. */
async function selecting() {
  const t = setup();
  await t.settle();
  const bar = t.section.querySelector<HTMLElement>('.db-bulk-bar')!;
  const box = (id: string) =>
    t.section.querySelector<HTMLInputElement>(
      `tr[data-id="${id}"] input.db-select-box`,
    )!;
  const all = t.section.querySelector<HTMLInputElement>(
    'thead input.db-select-box',
  )!;
  const selected = () =>
    [...t.section.querySelectorAll<HTMLElement>('tbody tr[data-id]')]
      .filter((tr) => tr.getAttribute('aria-selected') === 'true')
      .map((tr) => tr.dataset.id);
  const barButton = (text: string) =>
    [...bar.querySelectorAll<HTMLButtonElement>('button')].find(
      (b) => b.textContent === text,
    )!;
  const lastCall = (method: string) =>
    t.calls.findLast((call) => call.method === method)?.params;
  return { ...t, bar, box, all, selected, barButton, lastCall };
}

describe('selecting rows', () => {
  it('picks rows with their boxes, Ctrl-click and Shift-click, and shows the bar', async () => {
    const t = await selecting();
    expect(t.bar.hidden).toBe(true);
    t.box(SOUP).click();
    expect(t.selected()).toEqual([SOUP]);
    expect(t.bar.hidden).toBe(false);
    expect(t.bar.textContent).toContain('1 row selected');
    expect(t.all.indeterminate).toBe(true);

    // Ctrl-click a cell picks its row instead of editing it.
    t.cell(STEW, MINUTES).dispatchEvent(
      new MouseEvent('click', { bubbles: true, ctrlKey: true }),
    );
    expect(t.selected()).toEqual([SOUP, STEW]);
    expect(t.section.querySelector('.property-field')).toBeNull();
    expect(t.all.checked).toBe(true);

    t.all.click();
    expect(t.selected()).toEqual([]);
    expect(t.bar.hidden).toBe(true);

    // Shift-click picks every row from the last one picked.
    t.box(SOUP).click();
    t.cell(STEW, 'title').dispatchEvent(
      new MouseEvent('click', { bubbles: true, shiftKey: true }),
    );
    expect(t.selected()).toEqual([SOUP, STEW]);
    expect(t.opened).toEqual([]);
  });

  it('gives the keyboard back to a row when Clear selection hides the bar', async () => {
    const t = await selecting();
    t.box(SOUP).click();
    const clear = t.barButton('Clear selection');
    clear.focus();
    clear.click();
    expect(t.bar.hidden).toBe(true);
    expect(document.activeElement?.closest('tr')?.dataset.id).toBe(SOUP);
  });

  it('picks rows from the keyboard, and Escape clears them first', async () => {
    const t = await selecting();
    const soup = t.cell(SOUP, 'title');
    soup.focus();
    t.key(soup, 'x');
    expect(t.selected()).toEqual([SOUP]);
    t.key(soup, ' ', { shiftKey: true });
    expect(t.selected()).toEqual([]);

    t.key(soup, 'ArrowDown', { shiftKey: true });
    expect(t.selected()).toEqual([SOUP, STEW]);
    expect(document.activeElement).toBe(t.cell(STEW, 'title'));
    // Back up again: Stew leaves the range.
    t.key(document.activeElement!, 'ArrowUp', { shiftKey: true });
    expect(t.selected()).toEqual([SOUP]);

    t.key(document.activeElement!, 'a', { ctrlKey: true });
    expect(t.selected()).toEqual([SOUP, STEW]);
    t.key(document.activeElement!, 'Escape');
    expect(t.selected()).toEqual([]);
    // The keyboard stays in the table: the next Escape leaves.
    expect(document.activeElement).toBe(t.cell(SOUP, 'title'));
  });
});

describe('changing the selected rows', () => {
  it('sets a number on every row from the bar, and Ctrl+Z takes it back', async () => {
    const t = await selecting();
    t.all.click();
    t.barButton('Set property').click();
    const minutes = [
      ...document.querySelectorAll<HTMLElement>('[role="menuitem"]'),
    ].find((item) => item.textContent === 'Minutes')!;
    minutes.click();
    const field = t.bar.querySelector<HTMLInputElement>('.property-field')!;
    expect(document.activeElement).toBe(field);
    field.value = '15';
    t.key(field, 'Enter');
    await t.settle();

    expect(t.lastCall('databases.setMany')).toEqual({
      databaseId: expect.any(String),
      rowIds: [SOUP, STEW],
      propertyId: MINUTES,
      value: 15,
    });
    expect(t.label(SOUP, MINUTES)).toBe('Minutes: 15');
    expect(t.label(STEW, MINUTES)).toBe('Minutes: 15');
    expect(t.notices.at(-1)?.text).toBe('Minutes set on 2 rows.');
    expect(t.selected()).toEqual([SOUP, STEW]);

    const cell = t.cell(SOUP, 'title');
    cell.focus();
    t.key(cell, 'z', { ctrlKey: true });
    await t.settle();
    expect(t.lastCall('databases.undoSetMany')).toEqual({
      databaseId: expect.any(String),
      propertyId: MINUTES,
      value: 15,
      before: [
        { rowId: SOUP, value: 25 },
        { rowId: STEW, value: 90 },
      ],
    });
    expect(t.values.get(SOUP)?.[MINUTES]).toBe(25);
    expect(t.errors).toEqual([]);
  });

  it('ticks a checkbox on every row, or unticks it when all are ticked', async () => {
    const t = await selecting();
    t.all.click();
    const tick = () => {
      t.barButton('Set property').click();
      [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
        .find((item) => item.textContent === 'Tried')!
        .click();
    };
    tick();
    await t.settle();
    expect(t.lastCall('databases.setMany')?.value).toBe(true);
    expect(t.values.get(STEW)?.[TRIED]).toBe(true);
    tick();
    await t.settle();
    expect(t.lastCall('databases.setMany')?.value).toBeNull();
  });

  it('picks an option from its menu for every row', async () => {
    const t = await selecting();
    t.box(STEW).click();
    t.barButton('Set property').click();
    [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
      .find((item) => item.textContent === 'Stage')!
      .click();
    const field =
      document.querySelector<HTMLInputElement>('.choice-menu-field')!;
    expect(document.activeElement).toBe(field);
    t.key(field, 'Enter');
    await t.settle();
    expect(t.lastCall('databases.setMany')).toMatchObject({
      rowIds: [STEW],
      propertyId: STAGE,
    });
    expect(t.values.get(STEW)?.[STAGE]).toBe(COOKING);
  });

  it('moves the rows to the trash on a second press, with Undo', async () => {
    const t = await selecting();
    t.box(SOUP).click();
    const remove = t.barButton('Delete');
    remove.focus();
    remove.click();
    expect(t.calls.some((c) => c.method === 'databases.trashRows')).toBe(false);
    remove.click();
    await t.settle();
    await t.settle();
    expect(t.lastCall('databases.trashRows')).toMatchObject({ ids: [SOUP] });
    expect(t.titles()).toEqual(['Stew']);
    expect(t.bar.hidden).toBe(true);
    // The keyboard goes to the row that took its place.
    expect(document.activeElement).toBe(t.cell(STEW, 'title'));
    expect(t.notices.at(-1)?.text).toBe('Moved 1 row to the trash.');
    t.notices.at(-1)?.action?.run();
    await t.settle();
    expect(t.lastCall('databases.restoreRows')).toMatchObject({ ids: [SOUP] });
  });

  it('duplicates the rows, and Undo moves the copies to the trash', async () => {
    const t = await selecting();
    t.all.click();
    t.shell.commands.run('database.duplicateSelected');
    await t.settle();
    expect(t.lastCall('databases.duplicateRows')).toMatchObject({
      ids: [SOUP, STEW],
    });
    expect(t.notices.at(-1)?.text).toBe('Duplicated 2 rows.');
    t.notices.at(-1)?.action?.run();
    await t.settle();
    expect(t.lastCall('databases.trashRows')?.ids).toHaveLength(2);
  });

  it('offers its commands only while rows are selected', async () => {
    const t = await selecting();
    const cell = t.cell(SOUP, 'title');
    cell.focus();
    expect(t.can('database.selectRow')).toBe(true);
    expect(t.can('database.deleteSelected')).toBe(false);
    t.shell.commands.run('database.selectRow');
    expect(t.selected()).toEqual([SOUP]);
    expect(t.can('database.deleteSelected')).toBe(true);
    expect(t.can('database.setOnSelected')).toBe(true);
    t.shell.commands.run('database.clearSelection');
    expect(t.selected()).toEqual([]);
  });
});
