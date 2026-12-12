// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { needsYouKeyOf } from './keys.ts';

function press(
  key: string,
  target: EventTarget | null = document.body,
  mods: { ctrlKey?: boolean; shiftKey?: boolean } = {},
) {
  return {
    key,
    target,
    ctrlKey: mods.ctrlKey ?? false,
    shiftKey: mods.shiftKey ?? false,
    altKey: false,
    metaKey: false,
    defaultPrevented: false,
  };
}

describe('needsYouKeyOf', () => {
  it('reads the letters anywhere in the view', () => {
    expect(needsYouKeyOf(press('j'), false)).toBe('next');
    expect(needsYouKeyOf(press('K'), false)).toBe('previous');
    expect(needsYouKeyOf(press('a'), false)).toBe('allow');
    expect(needsYouKeyOf(press('d'), false)).toBe('deny');
    expect(needsYouKeyOf(press('o'), false)).toBe('open');
    expect(needsYouKeyOf(press('e'), false)).toBe('done');
    expect(needsYouKeyOf(press('u'), false)).toBe('unread');
    expect(needsYouKeyOf(press('x'), false)).toBe('pick');
    expect(needsYouKeyOf(press('Escape'), false)).toBe('back');
  });

  it('reads the arrows only in the list, where they scroll nothing else', () => {
    expect(needsYouKeyOf(press('ArrowDown'), true)).toBe('next');
    expect(needsYouKeyOf(press('ArrowUp'), true)).toBe('previous');
    expect(needsYouKeyOf(press('ArrowDown'), false)).toBeUndefined();
  });

  it('leaves keys typed in a field or held with a modifier alone', () => {
    const note = document.createElement('textarea');
    document.body.append(note);
    expect(needsYouKeyOf(press('a', note), false)).toBeUndefined();
    expect(
      needsYouKeyOf(press('j', document.body, { ctrlKey: true }), false),
    ).toBeUndefined();
    expect(
      needsYouKeyOf(press('A', document.body, { shiftKey: true }), false),
    ).toBeUndefined();
    expect(needsYouKeyOf(press('w'), false)).toBeUndefined();
  });

  it('reads Ctrl+A as selecting every item, but not in a field', () => {
    expect(
      needsYouKeyOf(press('a', document.body, { ctrlKey: true }), true),
    ).toBe('pickAll');
    // Outside the list it selects text, such as a review's summary.
    expect(
      needsYouKeyOf(press('a', document.body, { ctrlKey: true }), false),
    ).toBeUndefined();
    const note = document.createElement('textarea');
    document.body.append(note);
    expect(
      needsYouKeyOf(press('a', note, { ctrlKey: true }), true),
    ).toBeUndefined();
  });
});
