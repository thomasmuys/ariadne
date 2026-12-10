// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type {
  CaptureShortcutState,
  SetCaptureShortcutResult,
} from '../capture-shortcut.ts';
import { createCapturePanel, windowPlatform } from './capture-panel.ts';

const ON: CaptureShortcutState = {
  accelerator: 'Alt+Shift+Space',
  label: 'Alt+Shift+Space',
  status: 'on',
};
const TAKEN: CaptureShortcutState = {
  accelerator: 'Control+Shift+Space',
  label: 'Ctrl+Shift+Space',
  status: 'taken',
};

function setup(initial: CaptureShortcutState) {
  document.body.innerHTML = `
    <button id="open-capture">Quick capture <kbd hidden></kbd></button>
    <div id="capture-shortcut" hidden></div>`;
  const button = document.querySelector<HTMLButtonElement>('#open-capture')!;
  const root = document.querySelector<HTMLElement>('#capture-shortcut')!;
  let push: (state: CaptureShortcutState) => void = () => undefined;
  let answer: (result: SetCaptureShortcutResult) => void = () => undefined;
  const api = {
    openCapture: vi.fn(),
    getCaptureShortcut: vi.fn(async () => initial),
    onCaptureShortcut: vi.fn(
      (listener: (state: CaptureShortcutState) => void) => {
        push = listener;
        return () => undefined;
      },
    ),
    setCaptureShortcut: vi.fn<
      (accelerator: string | null) => Promise<SetCaptureShortcutResult>
    >(
      () =>
        new Promise<SetCaptureShortcutResult>((resolve) => {
          answer = resolve;
        }),
    ),
  };
  const onAttention = vi.fn<(reason: string | undefined) => void>();
  createCapturePanel({ button, root, api, platform: 'win32', onAttention });
  return {
    onAttention,
    button,
    root,
    api,
    push: (state: CaptureShortcutState) => push(state),
    answer: (result: SetCaptureShortcutResult) => answer(result),
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve));
const buttonNamed = (root: HTMLElement, name: string) =>
  [...root.querySelectorAll('button')].find((b) => b.textContent === name)!;
const keydown = (target: HTMLElement, init: KeyboardEventInit) =>
  target.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }),
  );

describe('capture panel', () => {
  it('opens quick capture from the sidebar and shows the hotkey', async () => {
    const { button, root, api } = setup(ON);
    await tick();
    expect(button.querySelector('kbd')!.hidden).toBe(false);
    expect(button.querySelector('kbd')!.textContent).toBe('Alt Shift Space');
    expect(root.textContent).toContain('Shortcut: Alt+Shift+Space');
    button.click();
    expect(api.openCapture).toHaveBeenCalledOnce();
  });

  it('says quietly when another app holds the hotkey', async () => {
    const { button, root } = setup(TAKEN);
    await tick();
    expect(root.hidden).toBe(false);
    expect(root.dataset.status).toBe('taken');
    expect(root.textContent).toContain(
      "Another app (often 1Password's Quick Access) uses Ctrl+Shift+Space, so quick capture has no shortcut.",
    );
    expect(button.querySelector('kbd')!.hidden).toBe(true);
  });

  it('records a new shortcut and switches to it', async () => {
    const { root, api, answer } = setup(TAKEN);
    await tick();
    buttonNamed(root, 'Choose another').click();
    const input = root.querySelector('input')!;
    expect(document.activeElement).toBe(input);
    keydown(input, { key: 'Control', code: 'ControlLeft', ctrlKey: true });
    expect(api.setCaptureShortcut).not.toHaveBeenCalled();
    const outside = vi.fn();
    document.addEventListener('keydown', outside);
    keydown(input, {
      key: 'K',
      code: 'KeyK',
      ctrlKey: true,
      altKey: true,
      shiftKey: true,
    });
    document.removeEventListener('keydown', outside);
    // The app's own Ctrl shortcuts never see it.
    expect(outside).not.toHaveBeenCalled();
    expect(api.setCaptureShortcut).toHaveBeenCalledWith('Control+Alt+Shift+K');
    answer({
      ok: true,
      state: {
        accelerator: 'Control+Alt+Shift+K',
        label: 'Ctrl+Alt+Shift+K',
        status: 'on',
      },
    });
    await tick();
    expect(root.textContent).toContain('Shortcut: Ctrl+Alt+Shift+K');
    expect(document.activeElement).toBe(buttonNamed(root, 'Change'));
  });

  it('keeps recording when the new shortcut is taken too', async () => {
    const { root, answer } = setup(ON);
    await tick();
    buttonNamed(root, 'Change').click();
    keydown(root.querySelector('input')!, {
      key: 'N',
      code: 'KeyN',
      ctrlKey: true,
      shiftKey: true,
    });
    answer({ ok: false, reason: 'taken', state: ON });
    await tick();
    expect(root.querySelector('[role="alert"]')!.textContent).toBe(
      'Another app already uses Ctrl+Shift+N. Try another.',
    );
    // Focus stays in the recorder, so the user can press another at once.
    expect(document.activeElement).toBe(root.querySelector('input'));
  });

  it('explains which keys work', async () => {
    const { root, api } = setup(ON);
    await tick();
    buttonNamed(root, 'Change').click();
    keydown(root.querySelector('input')!, {
      key: 'A',
      code: 'KeyA',
      shiftKey: true,
    });
    expect(api.setCaptureShortcut).not.toHaveBeenCalled();
    expect(root.querySelector('[role="alert"]')!.textContent).toContain(
      'Hold Ctrl, Alt or the Windows key',
    );
  });

  it('says why Ctrl+Alt with a letter is refused', async () => {
    const { root, api } = setup(ON);
    await tick();
    buttonNamed(root, 'Change').click();
    keydown(root.querySelector('input')!, {
      key: 'e',
      code: 'KeyE',
      ctrlKey: true,
      altKey: true,
    });
    expect(api.setCaptureShortcut).not.toHaveBeenCalled();
    expect(root.querySelector('[role="alert"]')!.textContent).toContain(
      'types characters on many keyboards',
    );
  });

  it('cancels with Escape and turns the hotkey off', async () => {
    const { root, api, answer } = setup(ON);
    await tick();
    buttonNamed(root, 'Change').click();
    keydown(root.querySelector('input')!, { key: 'Escape', code: 'Escape' });
    expect(root.querySelector('input')).toBeNull();
    expect(root.textContent).toContain('Shortcut: Alt+Shift+Space');

    buttonNamed(root, 'Change').click();
    buttonNamed(root, 'Turn off').click();
    expect(api.setCaptureShortcut).toHaveBeenCalledWith(null);
    answer({
      ok: true,
      state: { accelerator: null, label: '', status: 'off' },
    });
    await tick();
    expect(root.textContent).toContain('Quick capture has no shortcut.');
  });

  it('does not replace the recorder when another window changes the hotkey', async () => {
    const { root, push } = setup(ON);
    await tick();
    buttonNamed(root, 'Change').click();
    const input = root.querySelector('input')!;
    push({
      accelerator: 'Control+Alt+Shift+K',
      label: 'Ctrl+Alt+Shift+K',
      status: 'on',
    });
    expect(root.querySelector('input')).toBe(input);
    expect(document.activeElement).toBe(input);
    keydown(input, { key: 'Escape', code: 'Escape' });
    expect(root.textContent).toContain('Shortcut: Ctrl+Alt+Shift+K');
  });

  it('keeps a pushed state over an older first answer', async () => {
    const { root, push } = setup(ON);
    push(TAKEN);
    await tick();
    expect(root.dataset.status).toBe('taken');
  });
});

describe('windowPlatform', () => {
  it('tells macOS from the rest', () => {
    expect(windowPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)')).toBe(
      'darwin',
    );
    expect(windowPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64)')).toBe(
      'win32',
    );
  });

  it('flags Settings while another app holds the hotkey', async () => {
    const { onAttention, push } = setup(TAKEN);
    await tick();
    expect(onAttention).toHaveBeenLastCalledWith(
      'Another app holds the quick capture shortcut.',
    );
    push(ON);
    expect(onAttention).toHaveBeenLastCalledWith(undefined);
  });
});
