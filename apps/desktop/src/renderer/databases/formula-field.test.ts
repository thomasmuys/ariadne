// @vitest-environment happy-dom
import type { Property } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAddPropertyForm } from './add-property.ts';
import { createFormulaField } from './formula-field.ts';
import { cellOf } from './property-display.ts';
import {
  createPropertyMenu,
  type PropertyMenuOptions,
} from './property-menu.ts';

/* A formula's field, its set-up and how its values show (#913). */

const uuid = (n: number) =>
  `10000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const DB = uuid(1);

const property = (
  n: number,
  name: string,
  type: Property['type'],
  options: Property['options'] = {},
): Property => ({ id: uuid(n), databaseId: DB, name, type, options });

const OWN = [
  property(2, 'Price', 'number', { numberFormat: 'currency', currency: 'EUR' }),
  property(3, 'Quantity', 'number'),
  property(4, 'Done', 'checkbox'),
];

const settle = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));

/** Types `words` into `input` with the caret at the end. */
function type(input: HTMLInputElement, words: string): void {
  input.focus();
  input.value = words;
  input.setSelectionRange(words.length, words.length);
  input.dispatchEvent(new Event('input'));
}

const key = (
  input: HTMLInputElement,
  name: string,
  extra: KeyboardEventInit = {},
) =>
  input.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: name,
      bubbles: true,
      cancelable: true,
      ...extra,
    }),
  );

afterEach(() => document.body.replaceChildren());

describe('the formula field', () => {
  it('says what a formula gives, or what is wrong with it', () => {
    const field = createFormulaField({
      own: () => OWN,
      submit: () => undefined,
    });
    document.body.append(field.element);
    type(field.input, 'prop("Price") * prop("Quantity")');
    expect(field.check()).toBeUndefined();
    expect(field.element.textContent).toContain('Gives a number.');
    expect(field.input.getAttribute('aria-invalid')).toBeNull();
    type(field.input, 'prop("Prise")');
    expect(field.check()).toBe(
      'This database has no property “Prise”. Did you mean Price?',
    );
    expect(field.input.getAttribute('aria-invalid')).toBe('true');
    expect(
      field.element.querySelector('.formula-problem')?.textContent,
    ).toContain('Did you mean Price?');
  });

  it('offers functions and properties as you type, and Tab takes one', async () => {
    const field = createFormulaField({
      own: () => OWN,
      submit: () => undefined,
    });
    document.body.append(field.element);
    type(field.input, 'rou');
    await settle(100);
    const items = [...field.element.querySelectorAll('[role="option"]')];
    expect(items[0]?.textContent).toContain('round');
    key(field.input, 'Tab');
    expect(field.input.value).toBe('round()');
    expect(field.input.selectionStart).toBe(6);
    type(field.input, 'round(prop("Qu');
    await settle(100);
    expect(
      field.element.querySelector('[role="option"]')?.textContent,
    ).toContain('Quantity');
    key(field.input, 'ArrowDown');
    key(field.input, 'Enter');
    expect(field.input.value).toBe('round(prop("Quantity")');
  });

  it('lists everything on Ctrl+Space, and Escape closes only the list', async () => {
    const field = createFormulaField({
      own: () => OWN,
      submit: () => undefined,
    });
    document.body.append(field.element);
    field.input.focus();
    key(field.input, ' ', { ctrlKey: true });
    await settle(100);
    const names = [
      ...field.element.querySelectorAll('.formula-suggestion-name'),
    ].map((n) => n.textContent);
    expect(names.slice(0, 4)).toEqual(['Title', 'Price', 'Quantity', 'Done']);
    expect(names).toContain('dateBetween');
    const escape = new KeyboardEvent('keydown', {
      key: 'Escape',
      bubbles: true,
      cancelable: true,
    });
    field.input.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(true);
    expect(
      field.element.querySelector('[role="listbox"]')?.hasAttribute('hidden'),
    ).toBe(true);
  });

  it('submits on Enter when no suggestion is picked', () => {
    const submit = vi.fn();
    const field = createFormulaField({ own: () => OWN, submit });
    document.body.append(field.element);
    type(field.input, '1 + 1');
    key(field.input, 'Enter');
    expect(submit).toHaveBeenCalledOnce();
  });
});

describe('Add a property', () => {
  it('adds a formula with its words, and refuses one with a mistake', async () => {
    const add = vi.fn(() => Promise.resolve());
    const form = createAddPropertyForm({ add, databaseId: DB, own: () => OWN });
    document.body.append(form.element);
    const name = form.element.querySelector('input');
    if (!name) throw new Error('No name field');
    name.value = 'Total';
    const picker = form.element.querySelector(
      '[aria-label="Type"]',
    ) as HTMLElement & {
      value: string;
    };
    picker.value = 'formula';
    picker.dispatchEvent(new Event('change'));
    const words = form.element.querySelector<HTMLInputElement>(
      '[aria-label="Formula"]',
    );
    if (!words) throw new Error('No formula field');
    type(words, 'prop("Total") * 2');
    key(words, 'Enter');
    await settle();
    expect(add).not.toHaveBeenCalled();
    expect(form.element.querySelector('[role="alert"]')?.textContent).toBe(
      'A formula can’t read itself.',
    );
    type(words, 'prop("Price") * prop("Quantity")');
    key(words, 'Enter');
    await settle();
    expect(add).toHaveBeenCalledWith(
      'Total',
      'formula',
      {},
      {
        formula: 'prop("Price") * prop("Quantity")',
      },
    );
    form.close();
  });
});

describe('a formula’s menu', () => {
  const total = property(9, 'Total', 'formula', {
    formula: { expression: 'prop("Price") * 2', result: { type: 'number' } },
  });

  function menu(set: (words: string, was: string) => Promise<void>) {
    const options: PropertyMenuOptions = {
      property: total,
      canMoveUp: false,
      canMoveDown: false,
      rename: () => Promise.resolve(),
      previewRetype: () => Promise.resolve(0),
      retype: () => Promise.resolve(),
      setFormat: () => Promise.resolve(),
      formula: { own: [...OWN, total], set },
      duplicate: () => undefined,
      move: () => undefined,
      remove: () => undefined,
      done: () => undefined,
      showError: () => undefined,
    };
    const made = createPropertyMenu(options);
    document.body.append(made.element);
    return made;
  }

  it('changes the words on Enter, with what was there for Undo', () => {
    const set = vi.fn(() => Promise.resolve());
    const made = menu(set);
    const words = made.element.querySelector<HTMLInputElement>(
      '[aria-label="Formula"]',
    );
    if (!words) throw new Error('No formula field');
    expect(words.value).toBe('prop("Price") * 2');
    // A formula that gives a number takes a number's format.
    expect(made.element.querySelector('[aria-label="Format"]')).not.toBeNull();
    type(words, 'prop("Price") * 3');
    key(words, 'Enter');
    expect(set).toHaveBeenCalledWith('prop("Price") * 3', 'prop("Price") * 2');
    made.close();
    expect(set).toHaveBeenCalledOnce();
  });

  it('keeps words with a mistake out, and says why', () => {
    const set = vi.fn(() => Promise.resolve());
    const made = menu(set);
    const words = made.element.querySelector<HTMLInputElement>(
      '[aria-label="Formula"]',
    );
    if (!words) throw new Error('No formula field');
    type(words, 'prop("Price") *');
    key(words, 'Enter');
    expect(set).not.toHaveBeenCalled();
    expect(made.element.querySelector('[role="alert"]')?.textContent).toContain(
      "The formula wasn't changed",
    );
  });

  it('leaves the words as they were on Escape', () => {
    const set = vi.fn(() => Promise.resolve());
    const made = menu(set);
    const words = made.element.querySelector<HTMLInputElement>(
      '[aria-label="Formula"]',
    );
    if (!words) throw new Error('No formula field');
    type(words, 'prop("Price") * 4');
    key(words, 'Escape');
    expect(words.value).toBe('prop("Price") * 2');
    made.close();
    expect(set).not.toHaveBeenCalled();
  });
});

describe('a formula cell', () => {
  it('shows what it comes to: a number in its format, a tick, a date', () => {
    const money = property(10, 'Total', 'formula', {
      numberFormat: 'currency',
      currency: 'EUR',
      formula: { expression: '1', result: { type: 'number' } },
    });
    expect(cellOf(money, 1020).words).toMatch(/1,020\.00/);
    const tick = property(11, 'Big', 'formula', {
      formula: { expression: 'true', result: { type: 'checkbox' } },
    });
    expect(cellOf(tick, true).words).not.toBe('Empty');
    const due = property(12, 'Due', 'formula', {
      formula: { expression: 'today()', result: { type: 'date' } },
    });
    expect(cellOf(due, { start: '2026-12-10' }).words).toMatch(/10/);
  });
});
