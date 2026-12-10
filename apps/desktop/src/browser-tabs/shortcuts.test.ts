import { describe, expect, it } from 'vitest';
import { browserShortcut, windowKey, type KeyInput } from './shortcuts.ts';

const key = (k: string, mods: Partial<KeyInput> = {}): KeyInput => ({
  type: 'keyDown',
  key: k,
  control: false,
  meta: false,
  alt: false,
  shift: false,
  ...mods,
});

describe('browserShortcut', () => {
  it('reads Ctrl shortcuts on Windows and Linux', () => {
    expect(browserShortcut(key('t', { control: true }), false)).toBe('new-tab');
    expect(browserShortcut(key('W', { control: true }), false)).toBe(
      'close-tab',
    );
    expect(browserShortcut(key('l', { control: true }), false)).toBe(
      'focus-address',
    );
    expect(browserShortcut(key('r', { control: true }), false)).toBe('reload');
    expect(browserShortcut(key('F5'), false)).toBe('reload');
    expect(browserShortcut(key('ArrowLeft', { alt: true }), false)).toBe(
      'back',
    );
    expect(browserShortcut(key('ArrowRight', { alt: true }), false)).toBe(
      'forward',
    );
  });

  it('reads Cmd shortcuts on macOS', () => {
    expect(browserShortcut(key('t', { meta: true }), true)).toBe('new-tab');
    expect(browserShortcut(key('[', { meta: true }), true)).toBe('back');
    expect(browserShortcut(key('t', { control: true }), true)).toBeUndefined();
  });

  it('leaves other keys to the page', () => {
    expect(browserShortcut(key('t'), false)).toBeUndefined();
    expect(browserShortcut(key('k', { control: true }), false)).toBeUndefined();
    expect(
      browserShortcut(key('t', { control: true, shift: true }), false),
    ).toBeUndefined();
    expect(
      browserShortcut({ ...key('t', { control: true }), type: 'keyUp' }, false),
    ).toBeUndefined();
    expect(browserShortcut(key('[', { control: true }), false)).toBeUndefined();
  });
});

describe('windowKey', () => {
  it('reads the window command keys with Ctrl, or Cmd on macOS', () => {
    expect(windowKey(key('k', { control: true }), false)).toBe('k');
    expect(windowKey(key('J', { control: true }), false)).toBe('j');
    expect(windowKey(key('d', { meta: true }), true)).toBe('d');
    expect(windowKey(key('\\', { control: true }), false)).toBe('\\');
    // A layout where the backslash key types something else.
    expect(
      windowKey(key('#', { control: true, code: 'Backslash' }), false),
    ).toBe('\\');
  });

  it('leaves other keys and modifiers to the page', () => {
    expect(windowKey(key('k'), false)).toBeUndefined();
    expect(windowKey(key('t', { control: true }), false)).toBeUndefined();
    expect(windowKey(key('k', { meta: true }), false)).toBeUndefined();
    expect(windowKey(key('k', { control: true }), true)).toBeUndefined();
    expect(
      windowKey(key('k', { control: true, shift: true }), false),
    ).toBeUndefined();
    expect(
      windowKey(key('k', { control: true, alt: true }), false),
    ).toBeUndefined();
    expect(
      windowKey({ ...key('k', { control: true }), type: 'keyUp' }, false),
    ).toBeUndefined();
  });
});
