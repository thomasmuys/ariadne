// @vitest-environment happy-dom
import {
  propertyValueProblem,
  type HostEvent,
  type Property,
  type PropertyValue,
  type RowProperties,
} from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import type { NoticeAction } from '../notice.ts';
import { createPropertyBlock } from './property-block.ts';

const DB = '00000000-0000-4000-8000-000000000001';
const SOUP = '00000000-0000-4000-8000-000000000002';
const STEW = '00000000-0000-4000-8000-000000000003';
const uuid = (n: number) =>
  `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const STAGE = uuid(1);
const MINUTES = uuid(2);
const NOTES = uuid(3);
const TRIED = uuid(4);
const ID = uuid(5);
const NOT_STARTED = uuid(10);
const COOKING = uuid(11);

const property = (
  id: string,
  name: string,
  type: Property['type'],
  options: Property['options'] = {},
): Property => ({ id, databaseId: DB, name, type, options });

const PROPERTIES = [
  property(STAGE, 'Stage', 'select', {
    choices: [
      { id: NOT_STARTED, name: 'Not started', color: 'gray' },
      { id: COOKING, name: 'Cooking', color: 'blue' },
    ],
  }),
  property(MINUTES, 'Minutes', 'number'),
  property(NOTES, 'Notes', 'text'),
  property(TRIED, 'Tried', 'checkbox'),
  property(ID, 'ID', 'id', { idPrefix: 'R' }),
];

/** A host with Recipes' rows that stores and checks values as the real one does. */
function setup(
  values: Record<string, PropertyValue> = { [MINUTES]: 25, [ID]: 1 },
) {
  document.body.innerHTML = `<section id="block" hidden></section><div id="editor" tabindex="-1"></div>`;
  const rows = new Map<string, RowProperties>();
  const row = (
    id: string,
    own: Record<string, PropertyValue>,
  ): RowProperties => ({
    databaseId: DB,
    properties: PROPERTIES.map((p) => ({ ...p, options: { ...p.options } })),
    values: { ...own },
    createdAt: '2026-12-01T09:00:00.000Z',
    updatedAt: '2026-12-02T09:00:00.000Z',
    createdBy: 'user',
    editedBy: 'agent',
  });
  rows.set(SOUP, row(SOUP, values));
  rows.set(STEW, row(STEW, { [ID]: 2 }));
  const calls: { method: string; params: Record<string, unknown> }[] = [];
  const listeners: ((event: HostEvent) => void)[] = [];
  const errors: string[] = [];
  /** Set to make the next call fail, as a refusing host would. */
  let refuse: string | undefined;
  /** Set to hold the next call's answer until `release` runs. */
  let hold: Promise<void> | undefined;
  const notices: { text: string; action?: NoticeAction }[] = [];
  const copy = (id: string) => structuredClone(rows.get(id) ?? null);

  const handlers: Record<string, (params: Record<string, unknown>) => unknown> =
    {
      'databases.row': ({ id }) => copy(id as string),
      'databases.setValue': ({ rowId, propertyId, value }) => {
        const stored = rows.get(rowId as string)!;
        const target = stored.properties.find((p) => p.id === propertyId)!;
        if (value === null) delete stored.values[target.id];
        else {
          const problem = propertyValueProblem(target, value as PropertyValue);
          if (problem) throw new Error(problem);
          stored.values[target.id] = value as PropertyValue;
        }
        return copy(rowId as string);
      },
      'databases.addChoice': ({ propertyId, name }) => {
        const choice = {
          id: uuid(20 + calls.length),
          name: name as string,
          color: 'red' as const,
        };
        for (const stored of rows.values()) {
          const target = stored.properties.find((p) => p.id === propertyId)!;
          target.options.choices = [...(target.options.choices ?? []), choice];
        }
        return choice;
      },
      'databases.addProperty': ({ name, type }) => {
        const added = property(
          uuid(30),
          name as string,
          type as Property['type'],
        );
        for (const stored of rows.values()) stored.properties.push(added);
        return added;
      },
    };
  const api = {
    call: (method: string, params: Record<string, unknown>) => {
      calls.push({ method, params });
      const refused = refuse;
      refuse = undefined;
      const held = hold;
      hold = undefined;
      if (held) return held.then(() => handlers[method]!(params));
      try {
        if (refused) throw new Error(refused);
        return Promise.resolve(handlers[method]!(params));
      } catch (error) {
        return Promise.reject(
          error instanceof Error ? error : new Error(String(error)),
        );
      }
    },
    onHostEvent: (listener: (event: HostEvent) => void) => {
      listeners.push(listener);
      return () => {};
    },
    openWebLink: () => Promise.resolve(),
  };
  const root = document.querySelector<HTMLElement>('#block')!;
  const editor = document.querySelector<HTMLElement>('#editor')!;
  const block = createPropertyBlock({
    root,
    api: api as never,
    showError: (error) =>
      errors.push(error instanceof Error ? error.message : String(error)),
    notify: (text, action) => notices.push({ text, ...(action && { action }) }),
    onLeave: () => editor.focus(),
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  const cell = (name: string) =>
    [...root.querySelectorAll<HTMLButtonElement>('.property-value')].find((c) =>
      (c.getAttribute('aria-label') ?? '').startsWith(name),
    );
  const labels = () =>
    [...root.querySelectorAll('.property-value')].map((c) =>
      c.getAttribute('aria-label'),
    );
  const key = (target: Element, name: string) =>
    target.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: name,
        bubbles: true,
        cancelable: true,
      }),
    );
  const emit = (rows: string[] | null) =>
    listeners.forEach((listener) =>
      listener({
        type: 'event',
        event: 'databases.changed',
        data: { databaseId: DB, rows },
      }),
    );
  return {
    block,
    root,
    rows,
    calls,
    errors,
    settle,
    cell,
    labels,
    key,
    emit,
    editor,
    notices,
    refuse: (message: string) => {
      refuse = message;
    },
    /** Holds the next call's answer; the result lets it through. */
    hold: () => {
      let release = () => {};
      hold = new Promise((resolve) => {
        release = resolve;
      });
      return release;
    },
    loads: () => calls.filter((c) => c.method === 'databases.row').length,
    sets: () =>
      calls
        .filter((c) => c.method === 'databases.setValue')
        .map((c) => c.params),
  };
}

const typeInto = (field: HTMLInputElement, text: string) => {
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
};

describe('a row’s property block', () => {
  it('shows values, folds empty properties away and shows them on request', async () => {
    const t = setup();
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();

    expect(t.root.hidden).toBe(false);
    expect(t.labels()).toEqual(['Minutes: 25', 'ID: R-1']);
    const fold = t.root.querySelector<HTMLButtonElement>('.property-fold')!;
    expect(fold.textContent).toBe('Show 3 empty properties');
    expect(fold.getAttribute('aria-expanded')).toBe('false');

    fold.click();
    expect(t.labels()).toEqual([
      'Stage: Empty',
      'Minutes: 25',
      'Notes: Empty',
      'Tried',
      'ID: R-1',
    ]);
    expect(fold.textContent).toBe('Hide empty properties');
    expect(t.cell('ID')?.getAttribute('aria-disabled')).toBe('true');

    t.block.show(undefined);
    expect(t.root.hidden).toBe(true);
  });

  it('keeps one tab stop that the arrows move, and Escape leaves for the page', async () => {
    const t = setup();
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();
    const [minutes, id] = [t.cell('Minutes')!, t.cell('ID')!];
    expect([minutes.tabIndex, id.tabIndex]).toEqual([0, -1]);

    minutes.focus();
    t.key(minutes, 'ArrowDown');
    expect(document.activeElement).toBe(id);
    expect([minutes.tabIndex, id.tabIndex]).toEqual([-1, 0]);
    t.key(id, 'Home');
    expect(document.activeElement).toBe(minutes);
    t.key(minutes, 'Escape');
    expect(document.activeElement).toBe(t.editor);
  });

  it('edits a number in place: Enter saves, Escape keeps the old value', async () => {
    const t = setup();
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();
    t.cell('Minutes')!.focus();
    t.key(t.cell('Minutes')!, 'Enter');
    t.cell('Minutes')!.click();
    let field = t.root.querySelector<HTMLInputElement>('.property-field')!;
    expect(field.value).toBe('25');
    expect(document.activeElement).toBe(field);

    typeInto(field, '1,5');
    t.key(field, 'Enter');
    expect(t.cell('Minutes')?.getAttribute('aria-label')).toBe('Minutes: 1.5');
    await t.settle();
    expect(t.sets()).toEqual([
      { rowId: SOUP, propertyId: MINUTES, value: 1.5 },
    ]);
    expect(document.activeElement).toBe(t.cell('Minutes'));

    t.cell('Minutes')!.click();
    field = t.root.querySelector<HTMLInputElement>('.property-field')!;
    typeInto(field, '99');
    t.key(field, 'Escape');
    expect(t.cell('Minutes')?.getAttribute('aria-label')).toBe('Minutes: 1.5');
    expect(t.sets()).toHaveLength(1);
  });

  it('says why typed words can’t be a value and keeps the field until they can', async () => {
    const t = setup();
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();
    t.cell('Minutes')!.click();
    const field = t.root.querySelector<HTMLInputElement>('.property-field')!;
    typeInto(field, 'lots');
    t.key(field, 'Enter');
    expect(t.root.querySelector('.property-problem')?.textContent).toBe(
      'Minutes takes a number.',
    );
    expect(field.isConnected).toBe(true);

    // Leaving it then puts the stored value back and says so.
    field.dispatchEvent(new Event('blur'));
    expect(t.errors).toEqual([
      'Minutes takes a number. Minutes kept its value.',
    ]);
    expect(t.cell('Minutes')?.getAttribute('aria-label')).toBe('Minutes: 25');
    expect(t.sets()).toEqual([]);
  });

  it('starts editing text with the letter typed on it', async () => {
    const t = setup();
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();
    t.root.querySelector<HTMLButtonElement>('.property-fold')!.click();
    t.key(t.cell('Notes')!, 's');
    const field = t.root.querySelector<HTMLInputElement>('.property-field')!;
    expect(field.value).toBe('s');
    typeInto(field, 'salty');
    field.dispatchEvent(new Event('blur'));
    await t.settle();
    expect(t.cell('Notes')?.getAttribute('aria-label')).toBe('Notes: salty');
  });

  it('ticks a checkbox and takes a value off with Delete, keeping its line', async () => {
    const t = setup();
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();
    t.root.querySelector<HTMLButtonElement>('.property-fold')!.click();
    const tried = t.root.querySelector<HTMLButtonElement>('[role="checkbox"]')!;
    tried.click();
    await t.settle();
    expect(
      t.root.querySelector('[role="checkbox"]')?.getAttribute('aria-checked'),
    ).toBe('true');
    t.root.querySelector<HTMLButtonElement>('.property-fold')!.click();

    t.cell('Minutes')!.focus();
    t.key(t.cell('Minutes')!, 'Delete');
    await t.settle();
    expect(t.cell('Minutes')?.getAttribute('aria-label')).toBe(
      'Minutes: Empty',
    );
    expect(document.activeElement).toBe(t.cell('Minutes'));
    t.key(t.cell('ID')!, 'Delete');
    expect(t.sets()).toEqual([
      { rowId: SOUP, propertyId: TRIED, value: true },
      { rowId: SOUP, propertyId: MINUTES, value: null },
    ]);
  });

  it('picks an option from the menu by keyboard, and makes a new one', async () => {
    const t = setup();
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();
    t.root.querySelector<HTMLButtonElement>('.property-fold')!.click();
    const stage = t.cell('Stage')!;
    stage.click();
    const field =
      document.querySelector<HTMLInputElement>('.choice-menu-field')!;
    expect(document.activeElement).toBe(field);
    expect(stage.getAttribute('aria-expanded')).toBe('true');
    t.key(field, 'ArrowDown');
    t.key(field, 'Enter');
    await t.settle();
    expect(document.querySelector('.choice-menu-field')).toBeNull();
    expect(t.cell('Stage')?.getAttribute('aria-label')).toBe('Stage: Cooking');
    expect(document.activeElement).toBe(t.cell('Stage'));

    t.cell('Stage')!.click();
    const again =
      document.querySelector<HTMLInputElement>('.choice-menu-field')!;
    typeInto(again, 'Plated');
    t.key(again, 'Enter');
    await t.settle();
    await t.settle();
    expect(t.cell('Stage')?.getAttribute('aria-label')).toBe('Stage: Plated');
    expect(t.calls.some((c) => c.method === 'databases.addChoice')).toBe(true);
  });

  it('adds a property by name and type, shows it though empty and focuses it', async () => {
    const t = setup();
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();
    expect(t.block.showing).toBe(true);
    // As Add a property in Ctrl+K does.
    t.block.add();
    const name = document.querySelector<HTMLInputElement>(
      '.add-property input',
    )!;
    expect(document.activeElement).toBe(name);
    t.key(name, 'Enter');
    expect(
      document.querySelector('.add-property .property-problem')?.textContent,
    ).toBe('Give the property a name.');
    name.value = 'Serves';
    t.key(name, 'Enter');
    await t.settle();
    await t.settle();
    expect(t.calls.at(-1)).toEqual({
      method: 'databases.addProperty',
      params: { databaseId: DB, name: 'Serves', type: 'text' },
    });
    expect(document.querySelector('.add-property')).toBeNull();
    expect(t.labels()).toContain('Serves: Empty');
    expect(document.activeElement).toBe(t.cell('Serves'));
  });

  it('adds a number with the format picked for it', async () => {
    const t = setup();
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();
    t.block.add();
    const form = document.querySelector<HTMLElement>('.add-property')!;
    const [type, format] = [
      ...form.querySelectorAll<HTMLButtonElement & { value: string }>(
        '.picker',
      ),
    ];
    expect(format!.hidden).toBe(true);
    type!.value = 'number';
    type!.dispatchEvent(new Event('change'));
    expect(format!.hidden).toBe(false);
    format!.value = 'progress';
    const name = form.querySelector<HTMLInputElement>('input')!;
    name.value = 'Done';
    t.key(name, 'Enter');
    await t.settle();
    expect(t.calls.at(-1)?.params).toEqual({
      databaseId: DB,
      name: 'Done',
      type: 'number',
      options: { numberFormat: 'progress' },
    });
  });

  it('follows changes made elsewhere, but not under a field being typed in', async () => {
    const t = setup();
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();
    t.rows.get(SOUP)!.values[MINUTES] = 40;
    t.emit([STEW]);
    await t.settle();
    expect(t.cell('Minutes')?.getAttribute('aria-label')).toBe('Minutes: 25');
    t.emit([SOUP]);
    await t.settle();
    expect(t.cell('Minutes')?.getAttribute('aria-label')).toBe('Minutes: 40');

    t.cell('ID')!.focus();
    t.rows.get(SOUP)!.values[NOTES] = 'from an agent';
    t.root.querySelector<HTMLButtonElement>('.property-fold')!.click();
    t.cell('Notes')!.click();
    const field = t.root.querySelector<HTMLInputElement>('.property-field')!;
    typeInto(field, 'mine');
    t.emit(null);
    await t.settle();
    expect(field.isConnected).toBe(true);
    expect(field.value).toBe('mine');
    t.key(field, 'Escape');
    expect(t.cell('Notes')?.getAttribute('aria-label')).toBe(
      'Notes: from an agent',
    );
  });

  it('puts a value back and says why when the host refuses it', async () => {
    const t = setup();
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();
    t.refuse('Recipes is in the trash.');
    t.cell('Minutes')!.click();
    const field = t.root.querySelector<HTMLInputElement>('.property-field')!;
    typeInto(field, '30');
    t.key(field, 'Enter');
    expect(t.cell('Minutes')?.getAttribute('aria-label')).toBe('Minutes: 30');
    await t.settle();
    await t.settle();
    expect(t.errors).toEqual(['Recipes is in the trash.']);
    expect(t.cell('Minutes')?.getAttribute('aria-label')).toBe('Minutes: 25');
  });

  it('saves what is being typed before showing another row', async () => {
    const t = setup();
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();
    t.cell('Minutes')!.click();
    typeInto(t.root.querySelector<HTMLInputElement>('.property-field')!, '12');
    t.block.show({ id: STEW, databaseId: DB });
    await t.settle();
    expect(t.sets()).toEqual([{ rowId: SOUP, propertyId: MINUTES, value: 12 }]);
    expect(t.labels()).toEqual(['ID: R-2']);
  });

  it('turns its values off while the host is away, keeping the focus, and loads again on return', async () => {
    const t = setup();
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();
    t.cell('Minutes')!.focus();
    t.block.setConnected(false);
    const minutes = t.cell('Minutes')!;
    expect(minutes.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(minutes);
    expect(
      t.root.querySelector('.property-add')?.getAttribute('aria-disabled'),
    ).toBe('true');
    minutes.click();
    t.key(minutes, 'Delete');
    t.block.add();
    expect(document.querySelector('.property-field, .add-property')).toBeNull();
    expect(t.sets()).toEqual([]);

    // A change made while away arrives with the load on return.
    t.rows.get(SOUP)!.values[MINUTES] = 40;
    const loads = t.loads();
    t.block.setConnected(true);
    await t.settle();
    expect(t.loads()).toBe(loads + 1);
    expect(t.cell('Minutes')?.hasAttribute('aria-disabled')).toBe(false);
    expect(t.cell('Minutes')?.getAttribute('aria-label')).toBe('Minutes: 40');
    expect(document.activeElement).toBe(t.cell('Minutes'));
  });

  it('offers Undo after Delete, which puts the value back on its row', async () => {
    const t = setup();
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();
    t.key(t.cell('Minutes')!, 'Delete');
    await t.settle();
    expect(t.notices.map((n) => n.text)).toEqual(['Minutes cleared.']);
    // Undo after moving to another row still goes to the first.
    t.block.show({ id: STEW, databaseId: DB });
    await t.settle();
    t.notices[0]!.action!.run();
    await t.settle();
    expect(t.sets().at(-1)).toEqual({
      rowId: SOUP,
      propertyId: MINUTES,
      value: 25,
    });
    expect(t.rows.get(SOUP)!.values[MINUTES]).toBe(25);
    expect(t.labels()).toEqual(['ID: R-2']);
    // Nothing to take off: no notice.
    t.block.toggleEmpty();
    t.key(t.cell('Notes')!, 'Delete');
    expect(t.notices).toHaveLength(1);
  });

  it('drops a Create answered after its menu closed', async () => {
    const t = setup();
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();
    t.block.toggleEmpty();
    t.cell('Stage')!.click();
    const field =
      document.querySelector<HTMLInputElement>('.choice-menu-field')!;
    typeInto(field, 'Plated');
    const release = t.hold();
    t.key(field, 'Enter');
    t.key(field, 'Escape');
    expect(document.querySelector('.choice-menu-field')).toBeNull();
    t.block.show({ id: STEW, databaseId: DB });
    await t.settle();
    t.cell('Notes')!.click();
    const notes = t.root.querySelector<HTMLInputElement>('.property-field')!;
    release();
    await t.settle();
    await t.settle();
    expect(t.sets()).toEqual([]);
    // The field on the other row stays open, with the keys.
    expect(notes.isConnected).toBe(true);
    expect(document.activeElement).toBe(notes);
  });

  it('leaves the focus alone when a property is added after its form closed', async () => {
    const t = setup();
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();
    t.block.add();
    const name = document.querySelector<HTMLInputElement>(
      '.add-property input',
    )!;
    name.value = 'Serves';
    const release = t.hold();
    t.key(name, 'Enter');
    t.key(name, 'Escape');
    t.cell('Minutes')!.focus();
    release();
    await t.settle();
    await t.settle();
    expect(document.activeElement).toBe(t.cell('Minutes'));
    expect(t.labels()).toContain('Serves: Empty');
  });

  it('keeps the focus where a click took it when a text field closes', async () => {
    const t = setup();
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();
    t.cell('Minutes')!.click();
    const field = t.root.querySelector<HTMLInputElement>('.property-field')!;
    typeInto(field, '30');
    t.editor.focus();
    field.dispatchEvent(new Event('blur'));
    await t.settle();
    expect(t.sets()).toEqual([{ rowId: SOUP, propertyId: MINUTES, value: 30 }]);
    expect(document.activeElement).toBe(t.editor);
  });
});
