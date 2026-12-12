// @vitest-environment happy-dom
import {
  convertProperty,
  propertyValueProblem,
  type PropertySnapshot,
  type HostEvent,
  type Property,
  type PropertyValue,
  type RowProperties,
} from '@ariadne/contracts';
import { describe, expect, it, onTestFinished } from 'vitest';
import type { NoticeAction } from '../notice.ts';
import { setLinkSource } from './link-names.ts';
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

/**
 * The host's property changes over the fake rows: each row holds its own
 * copy of the properties, so every change goes to each.
 */
function shapeHandlers(
  rows: Map<string, RowProperties>,
): Record<string, (params: Record<string, unknown>) => unknown> {
  const all = () => [...rows.values()];
  const first = () => all()[0]!;
  const find = (id: unknown) => first().properties.find((p) => p.id === id)!;
  const valuesOf = (id: string) =>
    [...rows].flatMap(([rowId, row]) =>
      row.values[id] === undefined ? [] : [{ rowId, value: row.values[id] }],
    );
  const put = (snapshot: PropertySnapshot) => {
    for (const [rowId, row] of rows) {
      const at = row.properties.findIndex((p) => p.id === snapshot.property.id);
      if (at >= 0) row.properties.splice(at, 1);
      row.properties.splice(snapshot.position, 0, { ...snapshot.property });
      delete row.values[snapshot.property.id];
      const kept = snapshot.values.find((v) => v.rowId === rowId);
      if (kept) row.values[snapshot.property.id] = kept.value;
    }
    return snapshot.property;
  };
  const snapshotOf = (id: string): PropertySnapshot => ({
    property: structuredClone(find(id)),
    position: first().properties.findIndex((p) => p.id === id),
    values: valuesOf(id),
  });
  let copies = 0;
  return {
    'databases.previewRetype': ({ propertyId, type }) => ({
      lost: convertProperty(
        find(propertyId),
        { type: type as Property['type'] },
        valuesOf(propertyId as string),
        () => uuid(90),
      ).lost,
    }),
    'databases.changeProperty': ({ propertyId, name, type }) => {
      const id = propertyId as string;
      const before = snapshotOf(id);
      const shape = find(id);
      const converted = type
        ? convertProperty(
            shape,
            { type: type as Property['type'] },
            before.values,
            () => uuid(91),
          )
        : undefined;
      for (const row of all()) {
        const own = row.properties.find((p) => p.id === id)!;
        if (name) own.name = name as string;
        if (converted && type) {
          own.type = type as Property['type'];
          own.options = converted.options;
          delete row.values[id];
        }
      }
      for (const { rowId, value } of converted?.values ?? []) {
        rows.get(rowId)!.values[id] = value;
      }
      return {
        property: find(id),
        before: converted ? before : null,
        lost: converted?.lost ?? 0,
      };
    },
    'databases.duplicateProperty': ({ propertyId }) => {
      const source = snapshotOf(propertyId as string);
      const copy = {
        ...source.property,
        id: uuid(40 + copies++),
        name: `${source.property.name} 2`,
      };
      return put({ ...source, property: copy, position: source.position + 1 });
    },
    'databases.moveProperty': ({ propertyId, to }) => {
      for (const row of all()) {
        const at = row.properties.findIndex((p) => p.id === propertyId);
        const [moved] = row.properties.splice(at, 1);
        row.properties.splice(to as number, 0, moved!);
      }
      return first().properties;
    },
    'databases.deleteProperty': ({ propertyId }) => {
      const snapshot = snapshotOf(propertyId as string);
      for (const row of all()) {
        row.properties = row.properties.filter((p) => p.id !== propertyId);
        delete row.values[propertyId as string];
      }
      return snapshot;
    },
    'databases.restoreProperty': ({ snapshot }) =>
      put(snapshot as PropertySnapshot),
  };
}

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
      ...shapeHandlers(rows),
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

  it('offers every type, and two-way links to a project’s tasks (#1166)', async () => {
    const empty = { pages: () => [], tasks: () => [], projects: () => [] };
    const none = {
      ...empty,
      page: () => undefined,
      task: () => undefined,
      tasksReady: () => false,
      identities: () => new Map<string, string>(),
      openPage: () => undefined,
      openTask: () => undefined,
    };
    const game = uuid(40);
    setLinkSource({ ...none, projects: () => [{ id: game, name: 'Game' }] });
    onTestFinished(() => setLinkSource(none));
    const t = setup({ [MINUTES]: 25 });
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();
    t.block.add();
    const form = document.querySelector<HTMLElement>('.add-property')!;
    const type = form.querySelector<HTMLButtonElement & { value: string }>(
      '.picker',
    )!;
    const offered = [
      ...(type as unknown as { choices: { value: string }[] }).choices,
    ].map((c) => c.value);
    for (const kind of ['formula', 'rollup', 'id', 'createdBy', 'editedBy']) {
      expect(offered).toContain(kind);
    }
    type.value = 'relation';
    type.dispatchEvent(new Event('change'));
    const target = form.querySelector<HTMLButtonElement & { value: string }>(
      '[aria-label="Links to"]',
    )!;
    const twoWay = form.querySelector<HTMLElement>('.add-property-two-way')!;
    target.value = 'tasks';
    target.dispatchEvent(new Event('change'));
    expect(twoWay.hidden).toBe(true);
    target.value = `project:${game}`;
    target.dispatchEvent(new Event('change'));
    expect(twoWay.hidden).toBe(false);
    twoWay.querySelector('input')!.checked = true;
    const name = form.querySelector<HTMLInputElement>('input')!;
    name.value = 'Work';
    t.key(name, 'Enter');
    await t.settle();
    expect(t.calls.at(-1)?.params).toEqual({
      databaseId: DB,
      name: 'Work',
      type: 'relation',
      relation: { to: 'tasks', projectId: game, twoWay: true },
    });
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

  it('renames a property from its name, with Undo', async () => {
    const t = setup();
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();
    t.root
      .querySelector<HTMLButtonElement>(`[data-name="${MINUTES}"]`)!
      .click();
    const name = document.querySelector<HTMLInputElement>(
      '.property-menu-name',
    )!;
    expect(document.activeElement).toBe(name);
    typeInto(name, 'Time');
    t.key(name, 'Enter');
    await t.settle();

    expect(document.querySelector('.property-menu')).toBeNull();
    expect(document.activeElement).toBe(t.cell('Minutes'));
    expect(t.notices.at(-1)?.text).toBe('Renamed Minutes to Time.');
    t.emit(null);
    await t.settle();
    expect(t.labels()).toEqual(['Time: 25', 'ID: R-1']);

    t.notices.at(-1)?.action?.run();
    await t.settle();
    t.emit(null);
    await t.settle();
    expect(t.labels()).toEqual(['Minutes: 25', 'ID: R-1']);
  });

  it('leaves the name as it was on Escape', async () => {
    const t = setup();
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();
    t.root
      .querySelector<HTMLButtonElement>(`[data-name="${MINUTES}"]`)!
      .click();
    const name = document.querySelector<HTMLInputElement>(
      '.property-menu-name',
    )!;
    typeInto(name, 'Time');
    name.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        bubbles: true,
        cancelable: true,
      }),
    );
    await t.settle();
    expect(document.querySelector('.property-menu')).toBeNull();
    expect(t.calls.some((c) => c.method === 'databases.changeProperty')).toBe(
      false,
    );
    expect(document.activeElement).toBe(t.cell('Minutes'));
  });

  it('says how many values a new type can’t keep before changing it, and Undo brings them back', async () => {
    const t = setup({ [NOTES]: 'salty', [ID]: 1 });
    t.rows.get(STEW)!.values[NOTES] = '12';
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();
    t.cell('Notes')!.focus();
    t.cell('Notes')!.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'F10',
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    const menu = document.querySelector<HTMLElement>('.property-menu')!;
    const type = menu.querySelector<HTMLButtonElement & { value: string }>(
      '.picker',
    )!;
    type.value = 'number';
    type.dispatchEvent(new Event('change'));
    await t.settle();

    const warning = menu.querySelector('.property-menu-warning');
    expect(warning?.textContent).toBe(
      "1 value can't be kept as Number. Change anyway? Undo brings it back.",
    );
    expect(t.calls.some((c) => c.method === 'databases.changeProperty')).toBe(
      false,
    );
    expect(document.activeElement?.textContent).toBe('Change type');
    (document.activeElement as HTMLButtonElement).click();
    await t.settle();

    expect(t.rows.get(STEW)!.values[NOTES]).toBe(12);
    expect(t.rows.get(SOUP)!.values[NOTES]).toBeUndefined();
    expect(t.notices.at(-1)?.text).toBe(
      'Notes is a Number now; 1 value was left out.',
    );
    t.notices.at(-1)?.action?.run();
    await t.settle();
    expect(t.rows.get(SOUP)!.values[NOTES]).toBe('salty');
    expect(t.rows.get(STEW)!.values[NOTES]).toBe('12');
  });

  it('keeps the type of what Ariadne sets', async () => {
    const t = setup();
    for (const row of t.rows.values()) {
      row.properties.push(property(uuid(6), 'Made', 'createdTime'));
    }
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();
    // Ctrl+K acts only on the property the keyboard was last on.
    t.editor.focus();
    t.block.openMenu('type');
    expect(document.querySelector('.property-menu')).toBeNull();
    expect(t.block.focused).toBeUndefined();
    t.cell('Minutes')!.focus();
    t.editor.focus();
    expect(t.block.focused).toBeUndefined();
    t.cell('Minutes')!.focus();
    t.block.openMenu('type');
    // The tab stop is on Minutes, the first shown.
    expect(
      document.querySelector('.property-menu')?.getAttribute('aria-label'),
    ).toBe('Minutes: property');
    document
      .querySelector<HTMLElement>('.property-menu')!
      .dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
      );
    t.root
      .querySelector<HTMLButtonElement>(`[data-name="${uuid(6)}"]`)!
      .click();
    const type = document.querySelector<HTMLButtonElement>(
      '.property-menu .picker',
    )!;
    expect(type.hasAttribute('disabled')).toBe(true);
  });

  it('moves a property past the next one shown with Alt+Down, keeping the focus', async () => {
    const t = setup();
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();
    const minutes = t.cell('Minutes')!;
    minutes.focus();
    minutes.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'ArrowDown',
        altKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    // Shown at once, before the host answers.
    expect(t.labels()).toEqual(['ID: R-1', 'Minutes: 25']);
    expect(document.activeElement).toBe(t.cell('Minutes'));
    await t.settle();
    // Notes and Tried fold away between them: Minutes lands after ID.
    expect(t.calls.at(-2)?.params).toEqual({ propertyId: MINUTES, to: 4 });
    expect(t.rows.get(SOUP)!.properties.map((p) => p.name)).toEqual([
      'Stage',
      'Notes',
      'Tried',
      'ID',
      'Minutes',
    ]);
    expect(t.labels()).toEqual(['ID: R-1', 'Minutes: 25']);
  });

  it('deletes a property on a second press, moving on, and Undo puts it back', async () => {
    const t = setup();
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();
    t.cell('Minutes')!.focus();
    t.block.openMenu('delete');
    const remove = document.activeElement as HTMLButtonElement;
    expect(remove.textContent).toBe('Confirm delete');
    remove.click();
    await t.settle();
    t.emit(null);
    await t.settle();

    expect(t.labels()).toEqual(['ID: R-1']);
    expect(document.activeElement).toBe(t.cell('ID'));
    expect(t.notices.at(-1)?.text).toBe('Deleted Minutes from every row.');
    t.notices.at(-1)?.action?.run();
    await t.settle();
    t.emit(null);
    await t.settle();
    expect(t.labels()).toEqual(['Minutes: 25', 'ID: R-1']);
  });

  it('duplicates a property next to it and shows the copy', async () => {
    const t = setup();
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();
    t.cell('Minutes')!.focus();
    t.block.duplicate();
    await t.settle();
    t.emit(null);
    await t.settle();
    expect(t.labels()).toEqual(['Minutes: 25', 'Minutes 2: 25', 'ID: R-1']);
    expect(document.activeElement).toBe(t.cell('Minutes 2'));
    expect(t.notices.at(-1)?.text).toBe('Duplicated Minutes as Minutes 2.');
  });

  it('says so at 100 properties instead of adding one', async () => {
    const t = setup();
    for (const row of t.rows.values()) {
      for (let n = row.properties.length; n < 100; n += 1) {
        row.properties.push(property(uuid(100 + n), `P${n}`, 'text'));
      }
    }
    t.block.show({ id: SOUP, databaseId: DB });
    await t.settle();
    t.cell('Minutes')!.focus();
    t.block.add();
    t.block.duplicate();
    expect(document.querySelector('.add-property')).toBeNull();
    expect(t.errors).toEqual([
      'This database has 100 properties, the most it can have. Delete one to add another.',
      'This database has 100 properties, the most it can have. Delete one to add another.',
    ]);
  });
});
