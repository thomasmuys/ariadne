// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { edge, matchTyped, stepFrom, type PickerChoice } from './choices.ts';
import { placeMenu } from './parts/place.ts';
import { createPicker, Picker } from './picker.ts';

const FRUIT: PickerChoice[] = [
  { value: 'a', text: 'Apple' },
  { value: 'b', text: 'Banana' },
  { value: 'c', text: 'Blueberry', disabled: true, title: 'Out of season' },
  { value: 'd', text: 'Cherry' },
];

function setup(value = 'a') {
  const picker = createPicker({ className: 'field', choices: FRUIT, value });
  picker.setAttribute('aria-label', 'Fruit');
  document.body.append(picker);
  const changes: string[] = [];
  picker.addEventListener('change', () => changes.push(picker.value));
  picker.focus();
  return { picker, changes };
}

const press = (picker: Picker, key: string, init: KeyboardEventInit = {}) =>
  picker.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true, ...init }),
  );
const list = () => document.querySelector<HTMLElement>('[role="listbox"]');
const options = () => [
  ...document.querySelectorAll<HTMLElement>('[role="option"]'),
];
const active = (picker: Picker) =>
  document.getElementById(picker.getAttribute('aria-activedescendant') ?? '')
    ?.textContent;

afterEach(() => {
  document.body.replaceChildren();
  vi.useRealTimers();
});

describe('picker', () => {
  it('shows the value on a combobox button and reads like a select', () => {
    const { picker } = setup('b');
    expect(picker).toBeInstanceOf(HTMLButtonElement);
    expect(picker.type).toBe('button');
    expect(picker.className).toBe('picker field');
    expect(picker.getAttribute('role')).toBe('combobox');
    expect(picker.getAttribute('aria-expanded')).toBe('false');
    expect(picker.textContent).toBe('Banana');
    picker.value = 'd';
    expect(picker.textContent).toBe('Cherry');
    // A value that is no choice picks nothing, as a select does.
    picker.value = 'zz';
    expect(picker.value).toBe('');
    expect(picker.textContent).toBe('');
  });

  it('shows what a choice asks for once picked, and its text in the menu', () => {
    const picker = createPicker({
      choices: [
        {
          value: 'a',
          text: 'Apple',
          group: 'Orchard',
          shown: 'Apple · Orchard',
        },
      ],
    });
    document.body.append(picker);
    expect(picker.textContent).toBe('Apple · Orchard');
    picker.click();
    expect(options().map((o) => o.textContent)).toEqual(['Apple']);
  });

  it('keeps its value through new choices, or picks the first one', () => {
    const { picker } = setup('d');
    picker.setChoices([...FRUIT, { value: 'e', text: 'Elderberry' }]);
    expect(picker.value).toBe('d');
    picker.setChoices([
      { value: 'x', text: 'Gone', disabled: true },
      { value: 'y', text: 'Yuzu' },
    ]);
    expect(picker.value).toBe('y');
  });

  it('opens a listbox on click, and picks with a click', () => {
    const { picker, changes } = setup();
    picker.click();
    expect(picker.open).toBe(true);
    expect(picker.getAttribute('aria-expanded')).toBe('true');
    expect(picker.getAttribute('aria-controls')).toBe(list()!.id);
    expect(list()!.getAttribute('aria-label')).toBe('Fruit');
    expect(options().map((o) => o.textContent)).toEqual([
      'Apple',
      'Banana',
      'Blueberry',
      'Cherry',
    ]);
    expect(options()[0]!.dataset.current).toBe('true');
    expect(options()[2]!.getAttribute('aria-disabled')).toBe('true');
    expect(options()[2]!.title).toBe('Out of season');
    // A refused choice does nothing; the menu stays.
    options()[2]!.click();
    expect(picker.open).toBe(true);
    options()[3]!.click();
    expect(picker.open).toBe(false);
    expect(list()).toBeNull();
    expect(picker.value).toBe('d');
    expect(changes).toEqual(['d']);
    expect(document.activeElement).toBe(picker);
  });

  it('fires no change when the same choice is picked again', () => {
    const { picker, changes } = setup();
    picker.click();
    options()[0]!.click();
    expect(changes).toEqual([]);
  });

  it('moves with the arrows past refused choices and picks with Enter', () => {
    const { picker, changes } = setup('b');
    press(picker, 'ArrowDown');
    expect(picker.open).toBe(true);
    expect(active(picker)).toBe('Banana');
    press(picker, 'ArrowDown');
    expect(active(picker)).toBe('Cherry');
    press(picker, 'ArrowDown');
    expect(active(picker)).toBe('Cherry');
    press(picker, 'Home');
    expect(active(picker)).toBe('Apple');
    press(picker, 'End');
    press(picker, 'ArrowUp');
    expect(active(picker)).toBe('Banana');
    press(picker, 'Enter');
    expect(picker.open).toBe(false);
    expect(changes).toEqual([]);
    press(picker, 'End');
    expect(active(picker)).toBe('Cherry');
    press(picker, ' ');
    expect(changes).toEqual(['d']);
  });

  it('closes on Escape without picking, and keeps Escape from the view', () => {
    const { picker, changes } = setup();
    const escapes: string[] = [];
    document.body.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') escapes.push(event.key);
    });
    press(picker, 'ArrowDown');
    press(picker, 'ArrowDown');
    press(picker, 'Escape');
    expect(picker.open).toBe(false);
    expect(changes).toEqual([]);
    expect(escapes).toEqual([]);
    // Closed, Escape is the view's again.
    press(picker, 'Escape');
    expect(escapes).toEqual(['Escape']);
  });

  it('fires close whenever its menu closes, picked or not', () => {
    const { picker } = setup();
    const closes: string[] = [];
    picker.addEventListener('close', () => closes.push(picker.value));
    picker.close();
    expect(closes).toEqual([]);
    press(picker, 'ArrowDown');
    press(picker, 'Escape');
    press(picker, 'ArrowDown');
    press(picker, 'ArrowDown');
    press(picker, 'Enter');
    expect(closes).toEqual(['a', 'a']);
    expect(picker.value).toBe('b');
  });

  it('picks the active choice on Tab', () => {
    const { picker, changes } = setup();
    press(picker, 'ArrowDown');
    press(picker, 'ArrowDown');
    press(picker, 'Tab');
    expect(picker.open).toBe(false);
    expect(changes).toEqual(['b']);
  });

  it('finds a choice by typing its first letters', () => {
    vi.useFakeTimers();
    const { picker } = setup();
    press(picker, 'c');
    expect(picker.open).toBe(true);
    expect(active(picker)).toBe('Cherry');
    vi.advanceTimersByTime(1000);
    press(picker, 'b');
    expect(active(picker)).toBe('Banana');
    vi.advanceTimersByTime(1000);
    press(picker, 'a');
    expect(active(picker)).toBe('Apple');
  });

  it('closes when the focus or a click goes elsewhere, or it is taken out', () => {
    const { picker } = setup();
    picker.click();
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(picker.open).toBe(false);
    picker.click();
    picker.dispatchEvent(new FocusEvent('focusout'));
    expect(picker.open).toBe(false);
    picker.click();
    picker.remove();
    expect(list()).toBeNull();
  });

  it('jumps by page and to the ends, and Alt+Up picks', () => {
    const many = Array.from({ length: 30 }, (_, at) => ({
      value: String(at),
      text: `Item ${at}`,
    }));
    const { picker, changes } = setup();
    picker.setChoices(many);
    press(picker, 'End');
    expect(active(picker)).toBe('Item 29');
    press(picker, 'PageUp');
    expect(active(picker)).toBe('Item 19');
    press(picker, 'Home');
    press(picker, 'PageDown');
    expect(active(picker)).toBe('Item 10');
    press(picker, 'ArrowUp', { altKey: true });
    expect(picker.open).toBe(false);
    expect(changes).toEqual(['10']);
    press(picker, 'Home');
    expect(active(picker)).toBe('Item 0');
  });

  it('takes a space as part of a name being typed, and picks with it otherwise', () => {
    vi.useFakeTimers();
    const { picker, changes } = setup();
    picker.setChoices([
      { value: 'a', text: 'Apple' },
      { value: 'n', text: 'New York' },
      { value: 'w', text: 'New Zealand' },
    ]);
    picker.value = 'a';
    for (const key of 'new z') press(picker, key);
    expect(active(picker)).toBe('New Zealand');
    expect(picker.open).toBe(true);
    vi.advanceTimersByTime(1000);
    press(picker, ' ');
    expect(changes).toEqual(['w']);
  });

  it('keeps the keys on the value when the choices change while open', () => {
    const { picker } = setup('d');
    press(picker, 'ArrowDown');
    expect(active(picker)).toBe('Cherry');
    picker.setChoices(FRUIT.slice(0, 2));
    expect(picker.value).toBe('a');
    expect(active(picker)).toBe('Apple');
    expect(options()).toHaveLength(2);
  });

  it('keeps the keys where they are through a refresh while open', () => {
    const { picker } = setup('a');
    press(picker, 'ArrowDown');
    press(picker, 'ArrowDown');
    expect(active(picker)).toBe('Banana');
    // A refresh: the same choices, plus one, and the same value again.
    picker.setChoices([...FRUIT, { value: 'e', text: 'Damson' }]);
    picker.value = 'a';
    expect(active(picker)).toBe('Banana');
    expect(picker.open).toBe(true);
  });

  it('closes when turned off while open, and then picks nothing', () => {
    const { picker, changes } = setup();
    picker.click();
    const banana = options()[1]!;
    picker.disabled = true;
    expect(picker.open).toBe(false);
    banana.click();
    press(picker, 'ArrowDown');
    expect(changes).toEqual([]);
    expect(picker.open).toBe(false);
  });

  it('closes when what holds it scrolls, not when something else does', () => {
    const { picker } = setup();
    const elsewhere = document.createElement('div');
    document.body.append(elsewhere);
    picker.click();
    elsewhere.dispatchEvent(new Event('scroll'));
    expect(picker.open).toBe(true);
    document.body.dispatchEvent(new Event('scroll'));
    expect(picker.open).toBe(false);
  });

  it('names its menu after the label around it', () => {
    const label = document.createElement('label');
    document.body.append(label);
    const picker = createPicker({ choices: FRUIT });
    label.append('Fruit', picker);
    picker.click();
    expect(list()!.getAttribute('aria-labelledby')).toBe(label.id);
    expect(label.id).not.toBe('');
    // A press on the label's own text is not outside: it toggles shut.
    label.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(picker.open).toBe(true);
  });

  it('shows grouped choices under their headings', () => {
    const { picker } = setup();
    picker.setChoices([
      { value: '', text: 'Default', group: 'Claude sign-in' },
      { value: 'c:o', text: 'Opus', group: 'Claude sign-in' },
      { value: 'g:x', text: 'Gemini', group: 'Google' },
      { value: 'n', text: 'None' },
    ]);
    press(picker, 'End');
    const groups = [...list()!.querySelectorAll('[role="group"]')];
    expect(
      groups.map(
        (g) =>
          document.getElementById(g.getAttribute('aria-labelledby')!)
            ?.textContent,
      ),
    ).toEqual(['Claude sign-in', 'Google']);
    expect(groups[0]!.querySelectorAll('[role="option"]')).toHaveLength(2);
    expect(list()!.lastElementChild!.textContent).toBe('None');
    expect(active(picker)).toBe('None');
    press(picker, 'ArrowUp');
    expect(active(picker)).toBe('Gemini');
  });

  it('stays shut while disabled', () => {
    const { picker } = setup();
    picker.disabled = true;
    press(picker, 'ArrowDown');
    expect(picker.open).toBe(false);
  });

  it('opens its menu beside it, outside a label around it', () => {
    const label = document.createElement('label');
    const field = document.createElement('div');
    field.append(label);
    document.body.append(field);
    const picker = createPicker({ choices: FRUIT });
    label.append('Fruit', picker);
    picker.click();
    expect(label.nextElementSibling).toBe(list());
    options()[1]!.click();
    expect(picker.open).toBe(false);
    expect(picker.value).toBe('b');
  });
});

describe('choices', () => {
  it('steps past refused choices and stops at the ends', () => {
    expect(stepFrom(FRUIT, 1, 1)).toBe(3);
    expect(stepFrom(FRUIT, 3, -1)).toBe(1);
    expect(stepFrom(FRUIT, 3, 1)).toBe(3);
    expect(edge(FRUIT, -1)).toBe(3);
    expect(edge([{ value: 'x', text: 'X', disabled: true }], 1)).toBe(-1);
  });

  it('matches typed letters, cycling on a repeated one', () => {
    expect(matchTyped(FRUIT, 'b', 0)).toBe(1);
    // Blueberry is refused, so b again wraps back to Banana.
    expect(matchTyped(FRUIT, 'bb', 1)).toBe(1);
    expect(matchTyped(FRUIT, 'ch', 0)).toBe(3);
    expect(matchTyped(FRUIT, 'CHE', 3)).toBe(3);
    expect(matchTyped(FRUIT, 'z', 0)).toBe(-1);
  });
});

describe('placeMenu', () => {
  const viewport = { width: 800, height: 600 };

  it('puts the menu under its button', () => {
    expect(
      placeMenu(
        { left: 100, top: 100, bottom: 130, width: 120 },
        { width: 200, height: 150 },
        viewport,
      ),
    ).toEqual({ left: 100, top: 134, maxHeight: 458 });
  });

  it('puts it above when there is more room there', () => {
    expect(
      placeMenu(
        { left: 700, top: 500, bottom: 530, width: 80 },
        { width: 200, height: 150 },
        viewport,
      ),
    ).toEqual({ left: 592, top: 346, maxHeight: 488 });
  });
});
