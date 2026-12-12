// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createIconPicker } from './icon-picker.ts';
import { firstSymbol } from './symbols.ts';

describe('firstSymbol', () => {
  it('keeps the first symbol of typed or pasted text', () => {
    expect(firstSymbol('🎮')).toBe('🎮');
    expect(firstSymbol('  🎮 game ')).toBe('🎮');
    expect(firstSymbol('Ab')).toBe('A');
    // Joined emoji stay whole: a family, a flag, a skin tone.
    expect(firstSymbol('👨‍👩‍👧‍👦')).toBe('👨‍👩‍👧‍👦');
    expect(firstSymbol('🇧🇪')).toBe('🇧🇪');
    expect(firstSymbol('👍🏽!')).toBe('👍🏽');
  });

  it('gives nothing for blank text', () => {
    expect(firstSymbol('   ')).toBe('');
    expect(firstSymbol('')).toBe('');
  });
});

function setup() {
  document.body.innerHTML = '<button id="opener">Add icon</button>';
  const opener = document.querySelector<HTMLButtonElement>('#opener')!;
  const pick = vi.fn();
  const picker = createIconPicker({ parent: document.body, pick });
  const root = document.querySelector<HTMLElement>('.icon-picker')!;
  const field = root.querySelector('input')!;
  const choices = [...root.querySelectorAll<HTMLButtonElement>('.icon-choice')];
  const remove = [...root.querySelectorAll('button')].find(
    (b) => b.textContent === 'Remove icon',
  )!;
  const key = (target: Element, name: string) =>
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key: name, bubbles: true }),
    );
  return { opener, pick, picker, root, field, choices, remove, key };
}

afterEach(() => {
  document.body.innerHTML = '';
});

describe('icon picker', () => {
  it('opens with the field focused and Remove only for a set icon', () => {
    const { opener, picker, root, field, remove } = setup();
    picker.open(opener, '');
    expect(root.hidden).toBe(false);
    expect(document.activeElement).toBe(field);
    expect(remove.hidden).toBe(true);
    expect(opener.getAttribute('aria-expanded')).toBe('true');
    picker.close(false);
    picker.open(opener, '🎮');
    expect(remove.hidden).toBe(false);
  });

  it('saves a typed emoji on Enter and gives focus back', () => {
    const { opener, pick, picker, root, field, key } = setup();
    picker.open(opener, '');
    field.value = '🎮 game';
    key(field, 'Enter');
    expect(pick).toHaveBeenCalledWith('🎮');
    expect(root.hidden).toBe(true);
    expect(document.activeElement).toBe(opener);
  });

  it('keeps the picker open on Enter with nothing typed', () => {
    const { opener, pick, picker, root, field, key } = setup();
    picker.open(opener, '');
    field.value = '  ';
    key(field, 'Enter');
    expect(pick).not.toHaveBeenCalled();
    expect(root.hidden).toBe(false);
    expect(field.getAttribute('aria-invalid')).toBe('true');
    expect(root.querySelector('.field-problem')?.textContent).toBe(
      'Type or paste one emoji.',
    );
    field.value = '🎮';
    field.dispatchEvent(new Event('input'));
    expect(field.hasAttribute('aria-invalid')).toBe(false);
    expect(root.querySelector('.field-problem')).toBeNull();
  });

  it('picks a suggestion and removes the icon', () => {
    const { opener, pick, picker, choices, remove } = setup();
    picker.open(opener, '📄');
    expect(choices[0]?.getAttribute('aria-label')).toBe('Page');
    choices[12]!.click();
    expect(pick).toHaveBeenLastCalledWith('🎮');
    picker.open(opener, '🎮');
    remove.click();
    expect(pick).toHaveBeenLastCalledWith('');
  });

  it('moves through suggestions with arrow keys, one tab stop', () => {
    const { opener, picker, choices, key } = setup();
    picker.open(opener, '');
    choices[0]!.focus();
    key(choices[0]!, 'ArrowRight');
    expect(document.activeElement).toBe(choices[1]);
    key(choices[1]!, 'ArrowDown');
    expect(document.activeElement).toBe(choices[9]);
    key(choices[9]!, 'ArrowUp');
    key(choices[1]!, 'ArrowUp'); // already in the first row: stays
    expect(document.activeElement).toBe(choices[1]);
    expect(choices.filter((c) => c.tabIndex === 0)).toEqual([choices[1]]);
  });

  it('closes on Escape, giving focus back, and on a click elsewhere', () => {
    const { opener, picker, root, field, key } = setup();
    picker.open(opener, '');
    key(field, 'Escape');
    expect(root.hidden).toBe(true);
    expect(document.activeElement).toBe(opener);
    expect(opener.getAttribute('aria-expanded')).toBe('false');
    picker.open(opener, '');
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(root.hidden).toBe(true);
  });
});
