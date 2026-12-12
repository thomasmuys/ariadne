// @vitest-environment happy-dom
import type { Property, RollupInput } from '@ariadne/contracts';
import { describe, expect, it, vi } from 'vitest';
import { createAddPropertyForm } from './add-property.ts';
import { cellOf } from './property-display.ts';
import { createRollupFields } from './rollup-fields.ts';

/* A rollup's set-up and how its values show (#1140). */

const uuid = (n: number) =>
  `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [PROJECTS, ITEMS, LINKED, TODO, COST, DONE, NOTE] = [
  1, 2, 3, 4, 5, 6, 7,
].map(uuid) as [string, string, string, string, string, string, string];

const property = (
  id: string,
  databaseId: string,
  name: string,
  type: Property['type'],
  options: Property['options'] = {},
): Property => ({ id, databaseId, name, type, options });

const OWN = [
  property(LINKED, PROJECTS, 'Items', 'relation', {
    relation: { to: 'database', databaseId: ITEMS },
  }),
  property(TODO, PROJECTS, 'Todo', 'relation', { relation: { to: 'tasks' } }),
  property(NOTE, PROJECTS, 'Note', 'text'),
];
const RELATED = [
  property(COST, ITEMS, 'Cost', 'number', {
    numberFormat: 'currency',
    currency: 'EUR',
  }),
  property(DONE, ITEMS, 'Done', 'checkbox'),
  property(uuid(8), ITEMS, 'Back', 'relation', {
    relation: { to: 'pages' },
  }),
  property(uuid(11), ITEMS, 'Inner', 'rollup', {
    rollup: {
      relationId: uuid(8),
      propertyId: 'title',
      function: 'count',
      result: { type: 'number' },
    },
  }),
];

const picker = (root: HTMLElement, label: string) => {
  const control = root.querySelector(`[aria-label="${label}"]`);
  if (!control) throw new Error(`No ${label} picker`);
  return control as HTMLElement & {
    value: string;
    choices: readonly { value: string; text: string }[];
  };
};

const pick = (control: HTMLElement & { value: string }, value: string) => {
  control.value = value;
  control.dispatchEvent(new Event('change'));
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('rollup fields', () => {
  it('lists relations, the related properties a rollup reads, and their functions', async () => {
    const related = vi.fn(() => Promise.resolve(RELATED));
    const fields = createRollupFields({
      own: OWN,
      related,
      showError: () => undefined,
    });
    await settle();
    const root = fields.element;
    expect(picker(root, 'Relation').choices.map((c) => c.text)).toEqual([
      'Items',
      'Todo',
    ]);
    expect(related).toHaveBeenCalledWith(ITEMS);
    // A relation or rollup of the related rows is left out: a rollup can't read it.
    expect(picker(root, 'Property').choices.map((c) => c.text)).toEqual([
      'Title',
      'Cost',
      'Done',
    ]);
    const seen: RollupInput[] = [];
    fields.onChange((input) => seen.push(input));
    pick(picker(root, 'Property'), COST);
    expect(picker(root, 'Calculate').choices.map((c) => c.text)).toContain(
      'Sum',
    );
    pick(picker(root, 'Calculate'), 'sum');
    expect(seen.at(-1)).toEqual({
      relationId: LINKED,
      propertyId: COST,
      function: 'sum',
    });
    pick(picker(root, 'Relation'), TODO);
    await settle();
    // Tasks have only a title.
    expect(picker(root, 'Property').choices.map((c) => c.text)).toEqual([
      'Title',
    ]);
    expect(fields.input()).toMatchObject({
      relationId: TODO,
      propertyId: 'title',
    });
  });

  it('starts from a set-up once the related properties are in', async () => {
    const fields = createRollupFields({
      own: OWN,
      related: () => Promise.resolve(RELATED),
      value: {
        relationId: LINKED,
        propertyId: DONE,
        function: 'percent_checked',
      },
      showError: () => undefined,
    });
    await settle();
    expect(fields.input()).toEqual({
      relationId: LINKED,
      propertyId: DONE,
      function: 'percent_checked',
    });
  });

  it('says when the property it read is gone, and starts from Title', async () => {
    const fields = createRollupFields({
      own: OWN,
      related: () => Promise.resolve(RELATED),
      value: { relationId: LINKED, propertyId: uuid(99), function: 'sum' },
      showError: () => undefined,
    });
    await settle();
    expect(fields.element.textContent).toContain('is gone');
    expect(fields.input()).toMatchObject({ propertyId: 'title' });
  });

  it('keeps a pick made before the related properties are in', async () => {
    let answer: (value: Property[]) => void = () => undefined;
    const fields = createRollupFields({
      own: OWN,
      related: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
      value: { relationId: LINKED, propertyId: 'title', function: 'count' },
      showError: () => undefined,
    });
    pick(picker(fields.element, 'Calculate'), 'show');
    answer(RELATED);
    await settle();
    expect(fields.input()?.function).toBe('show');
  });

  it('says to add a relation first when the database has none', () => {
    const fields = createRollupFields({
      own: [OWN[2] as Property],
      related: () => Promise.resolve([]),
      showError: () => undefined,
    });
    expect(fields.element.textContent).toContain('Add a relation first');
    expect(fields.input()).toBeUndefined();
  });

  it('drops a related database read that comes after closing', async () => {
    let answer: (value: Property[]) => void = () => undefined;
    const fields = createRollupFields({
      own: OWN,
      related: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
      showError: () => undefined,
    });
    fields.close();
    answer(RELATED);
    await settle();
    expect(
      picker(fields.element, 'Property').choices.map((c) => c.text),
    ).toEqual(['Title']);
  });
});

describe('Add a property', () => {
  it('adds a rollup with what it reads', async () => {
    const add = vi.fn(() => Promise.resolve());
    const form = createAddPropertyForm({
      add,
      databaseId: PROJECTS,
      own: () => OWN,
      related: () => Promise.resolve(RELATED),
    });
    document.body.append(form.element);
    const name = form.element.querySelector('input');
    if (!name) throw new Error('No name field');
    name.value = 'Total';
    pick(picker(form.element, 'Type'), 'rollup');
    await settle();
    pick(picker(form.element, 'Property'), COST);
    pick(picker(form.element, 'Calculate'), 'sum');
    form.element.querySelector<HTMLButtonElement>('button.small')?.click();
    await settle();
    expect(add).toHaveBeenCalledWith(
      'Total',
      'rollup',
      {},
      {
        rollup: { relationId: LINKED, propertyId: COST, function: 'sum' },
      },
    );
    form.close();
    form.element.remove();
  });
});

describe('a rollup cell', () => {
  const total = property(uuid(9), PROJECTS, 'Total', 'rollup', {
    rollup: {
      relationId: LINKED,
      propertyId: COST,
      function: 'sum',
      result: { type: 'number', numberFormat: 'currency', currency: 'EUR' },
    },
  });

  it('shows what it comes to, as the related property reads', () => {
    expect(cellOf(total, 1020).words).toMatch(/1,020\.00/);
    expect(cellOf(total, undefined).words).toBe('Empty');
    const first = property(uuid(10), PROJECTS, 'First', 'rollup', {
      rollup: {
        relationId: LINKED,
        propertyId: COST,
        function: 'min',
        result: { type: 'date' },
      },
    });
    expect(cellOf(first, { start: '2026-12-10' }).words).toMatch(/10/);
  });
});
