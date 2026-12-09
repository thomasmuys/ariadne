import { describe, expect, it, vi } from 'vitest';
import {
  CaptureShortcut,
  defaultCaptureShortcut,
  isCaptureShortcut,
  likelyOwner,
  takesAltGr,
  shortcutFromKeys,
  shortcutLabel,
  type HotkeyRegistry,
  type KeyPress,
} from './capture-shortcut.ts';

const press = (over: Partial<KeyPress>): KeyPress => ({
  key: '',
  code: '',
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  metaKey: false,
  ...over,
});

describe('isCaptureShortcut', () => {
  it('takes a modifier other than Shift and one key', () => {
    expect(isCaptureShortcut('Alt+Shift+Space')).toBe(true);
    expect(isCaptureShortcut('Control+Alt+N')).toBe(true);
    expect(isCaptureShortcut('Super+F9')).toBe(true);
    expect(isCaptureShortcut('Command+Shift+7')).toBe(true);
  });

  it('refuses anything else', () => {
    for (const value of [
      'Space',
      'Shift+A',
      'Control+Control+A',
      'Control+',
      'Control+Tab',
      'Control+F13',
      'CommandOrControl+A',
      'Alt+a',
      `${'Control+'.repeat(20)}A`,
      42,
      null,
    ]) {
      expect(isCaptureShortcut(value), String(value)).toBe(false);
    }
  });

  it('accepts both defaults', () => {
    expect(isCaptureShortcut(defaultCaptureShortcut('win32'))).toBe(true);
    expect(isCaptureShortcut(defaultCaptureShortcut('darwin'))).toBe(true);
  });
});

describe('takesAltGr', () => {
  it('refuses Ctrl+Alt with a letter or digit outside macOS', () => {
    expect(takesAltGr('Control+Alt+E', 'win32')).toBe(true);
    expect(takesAltGr('Control+Alt+2', 'linux')).toBe(true);
    expect(takesAltGr('Control+Alt+E', 'darwin')).toBe(false);
    expect(takesAltGr('Control+Alt+Shift+E', 'win32')).toBe(false);
    expect(takesAltGr('Control+Alt+Space', 'win32')).toBe(false);
    expect(takesAltGr('Control+Alt+F5', 'win32')).toBe(false);
  });

  it('keeps such shortcuts from being recorded or set', () => {
    expect(
      shortcutFromKeys(
        press({ key: 'e', code: 'KeyE', ctrlKey: true, altKey: true }),
        'win32',
      ),
    ).toBeUndefined();
    const { shortcut } = setup(undefined);
    shortcut.start();
    expect(shortcut.set('Control+Alt+E')).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
  });
});

describe('likelyOwner', () => {
  it('names 1Password for its Quick Access default, and nothing else', () => {
    expect(likelyOwner('Control+Shift+Space', 'win32')).toBe(
      "1Password's Quick Access",
    );
    expect(likelyOwner('Command+Shift+Space', 'darwin')).toBe(
      "1Password's Quick Access",
    );
    expect(likelyOwner('Control+Shift+Space', 'darwin')).toBeUndefined();
    expect(
      likelyOwner(defaultCaptureShortcut('win32'), 'win32'),
    ).toBeUndefined();
    expect(
      likelyOwner(defaultCaptureShortcut('darwin'), 'darwin'),
    ).toBeUndefined();
  });
});

describe('shortcutLabel', () => {
  it('names keys the way each platform does', () => {
    expect(shortcutLabel('Control+Alt+Super+N', 'win32')).toBe(
      'Ctrl+Alt+Win+N',
    );
    expect(shortcutLabel('Command+Alt+Space', 'darwin')).toBe(
      'Cmd+Option+Space',
    );
  });
});

describe('shortcutFromKeys', () => {
  it('builds a shortcut from a key press', () => {
    expect(
      shortcutFromKeys(
        press({ key: 'n', code: 'KeyN', ctrlKey: true, altKey: true }),
        'darwin',
      ),
    ).toBe('Control+Alt+N');
    expect(
      shortcutFromKeys(
        press({ key: ' ', code: 'Space', altKey: true, shiftKey: true }),
        'win32',
      ),
    ).toBe('Alt+Shift+Space');
    expect(
      shortcutFromKeys(
        press({ key: 'F9', code: 'F9', metaKey: true }),
        'darwin',
      ),
    ).toBe('Command+F9');
  });

  it('follows the layout for letters and the position for digits', () => {
    // AZERTY: the key marked A sits where QWERTY has Q.
    expect(
      shortcutFromKeys(
        press({ key: 'a', code: 'KeyQ', ctrlKey: true }),
        'win32',
      ),
    ).toBe('Control+A');
    expect(
      shortcutFromKeys(
        press({ key: '&', code: 'Digit1', ctrlKey: true }),
        'win32',
      ),
    ).toBe('Control+1');
  });

  it('waits for a key and refuses keys without a real modifier', () => {
    expect(
      shortcutFromKeys(
        press({ key: 'Control', code: 'ControlLeft', ctrlKey: true }),
        'win32',
      ),
    ).toBeUndefined();
    expect(
      shortcutFromKeys(
        press({ key: 'A', code: 'KeyA', shiftKey: true }),
        'win32',
      ),
    ).toBeUndefined();
    expect(
      shortcutFromKeys(
        press({ key: 'Tab', code: 'Tab', ctrlKey: true }),
        'win32',
      ),
    ).toBeUndefined();
  });
});

function setup(stored: string | null | undefined, taken: string[] = []) {
  let saved = stored;
  const store = {
    get: vi.fn(() => saved),
    set: vi.fn((value: string | null) => {
      saved = value;
    }),
  };
  const held = new Set<string>();
  const registry = {
    register: vi.fn<HotkeyRegistry['register']>((accelerator) => {
      if (taken.includes(accelerator) || held.has(accelerator)) return false;
      held.add(accelerator);
      return true;
    }),
    unregister: vi.fn((accelerator: string) => {
      held.delete(accelerator);
    }),
  };
  const run = vi.fn();
  const shortcut = new CaptureShortcut({
    store,
    registry,
    platform: 'win32',
    run,
  });
  return { shortcut, store, registry, held, taken, run };
}

describe('CaptureShortcut', () => {
  it('registers the default until the user picks one', () => {
    const { shortcut, held } = setup(undefined);
    expect(shortcut.start()).toEqual({
      accelerator: 'Alt+Shift+Space',
      label: 'Alt+Shift+Space',
      status: 'on',
    });
    expect([...held]).toEqual(['Alt+Shift+Space']);
  });

  it('reports a taken hotkey instead of failing', () => {
    const { shortcut } = setup('Control+Shift+Space', ['Control+Shift+Space']);
    expect(shortcut.start()).toEqual({
      accelerator: 'Control+Shift+Space',
      label: 'Ctrl+Shift+Space',
      status: 'taken',
    });
  });

  it('starts with no hotkey when the user turned it off', () => {
    const { shortcut, registry } = setup(null);
    expect(shortcut.start().status).toBe('off');
    expect(registry.register).not.toHaveBeenCalled();
  });

  it('treats an accelerator Electron rejects as taken', () => {
    const { shortcut, registry } = setup(undefined);
    registry.register.mockImplementation(() => {
      throw new Error('bad accelerator');
    });
    expect(shortcut.start().status).toBe('taken');
  });

  it('switches only once the new hotkey is registered', () => {
    const { shortcut, store, held } = setup(undefined, ['Control+Shift+N']);
    shortcut.start();
    const refused = shortcut.set('Control+Shift+N');
    expect(refused).toMatchObject({ ok: false, reason: 'taken' });
    expect(refused.state.accelerator).toBe('Alt+Shift+Space');
    expect([...held]).toEqual(['Alt+Shift+Space']);
    expect(store.set).not.toHaveBeenCalled();

    const done = shortcut.set('Control+Alt+Shift+K');
    expect(done).toMatchObject({ ok: true, state: { status: 'on' } });
    expect([...held]).toEqual(['Control+Alt+Shift+K']);
    expect(store.set).toHaveBeenCalledWith('Control+Alt+Shift+K');
  });

  it('leaves a taken hotkey for a free one', () => {
    const { shortcut, held } = setup('Control+Shift+Space', [
      'Control+Shift+Space',
    ]);
    shortcut.start();
    expect(shortcut.set('Control+Alt+Shift+K').ok).toBe(true);
    expect([...held]).toEqual(['Control+Alt+Shift+K']);
  });

  it('tries a taken hotkey again when chosen again', () => {
    const { shortcut, taken, store } = setup('Control+Shift+Space', [
      'Control+Shift+Space',
    ]);
    shortcut.start();
    expect(shortcut.set('Control+Shift+Space').ok).toBe(false);
    taken.length = 0; // The other app quit.
    expect(shortcut.set('Control+Shift+Space')).toMatchObject({
      ok: true,
      state: { status: 'on' },
    });
    expect(store.set).toHaveBeenCalledWith('Control+Shift+Space');
  });

  it('turns the hotkey off and on', () => {
    const { shortcut, held, store } = setup(undefined);
    shortcut.start();
    expect(shortcut.set(null)).toMatchObject({
      ok: true,
      state: { status: 'off', accelerator: null, label: '' },
    });
    expect(held.size).toBe(0);
    expect(store.set).toHaveBeenCalledWith(null);
    expect(shortcut.set('Alt+Shift+Space').state.status).toBe('on');
  });

  it('refuses an invalid shortcut without touching anything', () => {
    const { shortcut, registry, store } = setup(undefined);
    shortcut.start();
    registry.register.mockClear();
    expect(shortcut.set('Shift+A')).toMatchObject({
      ok: false,
      reason: 'invalid',
    });
    expect(registry.register).not.toHaveBeenCalled();
    expect(store.set).not.toHaveBeenCalled();
  });

  it('keeps the old hotkey when the new one cannot be saved', () => {
    const { shortcut, store, held } = setup(undefined);
    shortcut.start();
    store.set.mockImplementation(() => {
      throw new Error('disk full');
    });
    expect(() => shortcut.set('Control+Alt+Shift+K')).toThrow('disk full');
    expect([...held]).toEqual(['Alt+Shift+Space']);
    expect(shortcut.state().accelerator).toBe('Alt+Shift+Space');
  });

  it('runs quick capture from the hotkey and lets go on stop', () => {
    const { shortcut, registry, run, held } = setup(undefined);
    shortcut.start();
    const [, callback] = registry.register.mock.calls[0]!;
    callback();
    expect(run).toHaveBeenCalledOnce();
    shortcut.stop();
    expect(held.size).toBe(0);
  });
});
