import { describe, expect, it } from 'vitest';
import {
  browserShortcut,
  shortcutLabel,
  windowKey,
  type KeyInput,
  type ToolbarShortcut,
} from './shortcuts.ts';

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

  it('reads find and zoom, with plus typed with or without Shift', () => {
    const ctrl = { control: true };
    expect(browserShortcut(key('f', ctrl), false)).toBe('find');
    expect(browserShortcut(key('F', { meta: true }), true)).toBe('find');
    expect(browserShortcut(key('=', ctrl), false)).toBe('zoom-in');
    expect(browserShortcut(key('+', ctrl), false)).toBe('zoom-in');
    expect(browserShortcut(key('+', { ...ctrl, shift: true }), false)).toBe(
      'zoom-in',
    );
    expect(browserShortcut(key('-', ctrl), false)).toBe('zoom-out');
    expect(browserShortcut(key('0', { meta: true }), true)).toBe('zoom-reset');
    // Shift with anything but plus is not a zoom.
    expect(
      browserShortcut(key('_', { ...ctrl, shift: true }), false),
    ).toBeUndefined();
    expect(browserShortcut(key('+', { shift: true }), false)).toBeUndefined();
  });

  it('reads Ctrl+P (Cmd+P on macOS) as print, without Shift or Alt', () => {
    expect(browserShortcut(key('p', { control: true }), false)).toBe('print');
    expect(browserShortcut(key('P', { meta: true }), true)).toBe('print');
    expect(browserShortcut(key('p', { meta: true }), false)).toBeUndefined();
    expect(
      browserShortcut(key('P', { control: true, shift: true }), false),
    ).toBeUndefined();
    expect(
      browserShortcut(key('p', { control: true, alt: true }), false),
    ).toBeUndefined();
  });

  it('reads Cmd shortcuts on macOS', () => {
    expect(browserShortcut(key('t', { meta: true }), true)).toBe('new-tab');
    expect(browserShortcut(key('[', { meta: true }), true)).toBe('back');
    expect(browserShortcut(key('t', { control: true }), true)).toBeUndefined();
  });

  it('reads the tab keys: reopen, next and previous, and 1 to 9', () => {
    const ctrl = { control: true };
    const shift = { shift: true };
    expect(browserShortcut(key('T', { ...ctrl, ...shift }), false)).toBe(
      'reopen-tab',
    );
    expect(browserShortcut(key('T', { meta: true, ...shift }), true)).toBe(
      'reopen-tab',
    );
    expect(browserShortcut(key('PageUp', { ...ctrl, ...shift }), false)).toBe(
      'move-tab-left',
    );
    expect(browserShortcut(key('PageDown', { ...ctrl, ...shift }), false)).toBe(
      'move-tab-right',
    );
    expect(browserShortcut(key('PageDown', ctrl), false)).toBeUndefined();
    // Ctrl+Tab takes Ctrl on macOS too, as in other browsers there.
    for (const mac of [false, true]) {
      expect(browserShortcut(key('Tab', ctrl), mac)).toBe('next-tab');
      expect(browserShortcut(key('Tab', { ...ctrl, ...shift }), mac)).toBe(
        'previous-tab',
      );
    }
    expect(browserShortcut(key('Tab'), false)).toBeUndefined();
    expect(browserShortcut(key('Tab', { meta: true }), true)).toBeUndefined();
    expect(browserShortcut(key('Tab', { ...ctrl, alt: true }), false)).toBe(
      undefined,
    );
    expect(browserShortcut(key('1', ctrl), false)).toBe('tab-1');
    expect(browserShortcut(key('8', { meta: true }), true)).toBe('tab-8');
    expect(browserShortcut(key('9', ctrl), false)).toBe('last-tab');
    // By the physical key: a French keyboard types & on the 1 key.
    expect(browserShortcut(key('&', { ...ctrl, code: 'Digit1' }), false)).toBe(
      'tab-1',
    );
    expect(browserShortcut(key('3', { ...ctrl, code: 'Numpad3' }), false)).toBe(
      'tab-3',
    );
    // With Num Lock off, the keypad's 1 is End: the page's.
    expect(
      browserShortcut(key('End', { ...ctrl, code: 'Numpad1' }), false),
    ).toBeUndefined();
    // Ctrl+0 stays the zoom's, and Alt or Shift with a digit is the page's.
    expect(browserShortcut(key('0', ctrl), false)).toBe('zoom-reset');
    expect(
      browserShortcut(key('1', { ...ctrl, alt: true }), false),
    ).toBeUndefined();
    expect(
      browserShortcut(key('!', { ...ctrl, ...shift, code: 'Digit1' }), false),
    ).toBeUndefined();
    expect(browserShortcut(key('1', { control: true }), true)).toBeUndefined();
  });

  it('leaves other keys to the page', () => {
    expect(browserShortcut(key('t'), false)).toBeUndefined();
    expect(browserShortcut(key('k', { control: true }), false)).toBeUndefined();
    expect(
      browserShortcut(key('w', { control: true, shift: true }), false),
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

  it('reads slash with or without Shift, which some layouts need for it', () => {
    expect(windowKey(key('/', { control: true }), false)).toBe('/');
    expect(windowKey(key('/', { meta: true }), true)).toBe('/');
    expect(windowKey(key('/', { control: true, shift: true }), false)).toBe(
      '/',
    );
    // Shift with the backslash key types another character: not the sidebar.
    expect(
      windowKey(
        key('|', { control: true, shift: true, code: 'Backslash' }),
        false,
      ),
    ).toBeUndefined();
  });

  it('opens Upcoming with Shift+D and the command key, leaving D for Today', () => {
    expect(windowKey(key('D', { control: true, shift: true }), false)).toBe(
      'shift+d',
    );
    expect(windowKey(key('D', { meta: true, shift: true }), true)).toBe(
      'shift+d',
    );
    expect(windowKey(key('d', { control: true }), false)).toBe('d');
  });

  it('reads Ctrl+Shift+U, which opens Needs you', () => {
    expect(windowKey(key('U', { control: true, shift: true }), false)).toBe(
      'shift+u',
    );
    expect(windowKey(key('U', { meta: true, shift: true }), true)).toBe(
      'shift+u',
    );
    // Without Shift, U is the page's own (underline in editors).
    expect(windowKey(key('u', { control: true }), false)).toBeUndefined();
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

describe('shortcutLabel', () => {
  /** The key press a label names, the way a person would press it. */
  const press = (label: string): KeyInput => {
    const [mods, k = ''] = label.startsWith('⌘')
      ? ['⌘', label.slice(1)]
      : (label.split('+') as [string, string]);
    const name =
      { Left: 'ArrowLeft', Right: 'ArrowRight' }[k] ?? k.toLowerCase();
    return key(name, {
      control: mods === 'Ctrl',
      alt: mods === 'Alt',
      meta: mods === '⌘',
    });
  };

  it('names a key press that does what the button does', () => {
    const all: ToolbarShortcut[] = [
      'back',
      'forward',
      'reload',
      'new-tab',
      'zoom-reset',
    ];
    for (const mac of [false, true]) {
      for (const shortcut of all) {
        expect(browserShortcut(press(shortcutLabel(shortcut, mac)), mac)).toBe(
          shortcut,
        );
      }
    }
  });
});
