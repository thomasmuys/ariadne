import { describe, expect, it } from 'vitest';
import { browserShortcut, type KeyInput } from './shortcuts.ts';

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
