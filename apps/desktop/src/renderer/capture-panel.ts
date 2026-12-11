import type { AriadneBridge } from '../ipc.ts';
import {
  likelyOwner,
  shortcutFromKeys,
  takesAltGr,
  shortcutLabel,
  type CaptureShortcutState,
} from '../capture-shortcut.ts';
import { button as plainButton, el } from './dom.ts';
import { errorText } from './error-text.ts';
import type { SettingsSection } from './settings/settings-section.ts';

type CaptureApi = Pick<
  AriadneBridge,
  | 'openCapture'
  | 'getCaptureShortcut'
  | 'onCaptureShortcut'
  | 'setCaptureShortcut'
>;

export interface CapturePanelOptions {
  /** The sidebar button that opens quick capture; its `<kbd>` shows the hotkey. */
  button: HTMLButtonElement;
  /** Where the hotkey line and its setting are drawn. */
  root: HTMLElement;
  api: CaptureApi;
  /** `process.platform` as far as a window can tell. */
  platform: string;
  /** Hears when another app holds the hotkey, for the Settings button. */
  onAttention?: (reason: string | undefined) => void;
}

const MODIFIER_KEYS = new Set(['Control', 'Alt', 'Shift', 'Meta', 'AltGraph']);

function pick(event: KeyboardEvent) {
  const { key, code, ctrlKey, altKey, shiftKey, metaKey } = event;
  return { key, code, ctrlKey, altKey, shiftKey, metaKey };
}

/** The platform from the user agent: only macOS names its keys differently. */
export function windowPlatform(userAgent: string): string {
  return /Macintosh|Mac OS X/.test(userAgent) ? 'darwin' : 'win32';
}

/**
 * Quick capture in Settings: a button that opens it from inside the app,
 * and a quiet line that shows its global hotkey. When another app holds the
 * hotkey, the line says so and offers to record another; nothing interrupts
 * the user at start.
 */
export function createCapturePanel({
  button,
  root,
  api,
  platform,
  onAttention = () => undefined,
}: CapturePanelOptions): void {
  let state: CaptureShortcutState | undefined;
  /** Recording a new shortcut: what was said last, and whether a set runs. */
  let recording: { message: string; busy: boolean } | undefined;
  /** Put focus back in the recorder at the next redraw (after a failed set). */
  let refocus = false;

  button.addEventListener('click', () => api.openCapture());

  const announcer = document.createElement('p');
  announcer.className = 'visually-hidden';
  announcer.setAttribute('role', 'status');
  root.after(announcer);

  function action(label: string, onClick: () => void): HTMLButtonElement {
    return plainButton(label, onClick, { disabled: recording?.busy ?? false });
  }

  /** Who holds a hotkey, as far as anyone can tell. */
  function takenBy(accelerator: string): string {
    const owner = likelyOwner(accelerator, platform);
    return owner ? `Another app (often ${owner})` : 'Another app';
  }

  function text(content: string): HTMLSpanElement {
    const span = document.createElement('span');
    span.textContent = content;
    return span;
  }

  function apply(next: CaptureShortcutState): void {
    state = next;
    render();
  }

  function flag(): void {
    onAttention(
      state?.status === 'taken'
        ? 'Another app holds the quick capture shortcut.'
        : undefined,
    );
  }

  function stopRecording(focusChange: boolean): void {
    recording = undefined;
    render();
    if (focusChange) {
      root.querySelector<HTMLButtonElement>('button')?.focus();
    }
  }

  function choose(accelerator: string | null): void {
    if (!recording || recording.busy) return;
    recording.busy = true;
    recording.message = '';
    render();
    void api
      .setCaptureShortcut(accelerator)
      .then((result) => {
        state = result.state;
        if (!recording) {
          render();
          return;
        }
        if (result.ok) {
          announcer.textContent = accelerator
            ? `Quick capture now opens with ${result.state.label}.`
            : 'Quick capture has no shortcut now.';
          stopRecording(true);
          return;
        }
        recording.busy = false;
        refocus = true;
        recording.message =
          result.reason === 'taken' && accelerator
            ? `${takenBy(accelerator)} already uses ${shortcutLabel(accelerator, platform)}. Try another.`
            : 'Ariadne cannot use that shortcut. Try another.';
        render();
      })
      .catch((error: unknown) => {
        if (!recording) return;
        recording.busy = false;
        refocus = true;
        recording.message = errorText(error);
        render();
      });
  }

  function recorder(): HTMLElement {
    const box = document.createElement('div');
    box.className = 'capture-recorder';
    const input = document.createElement('input');
    input.readOnly = true;
    input.placeholder = 'Press the new shortcut';
    input.setAttribute('aria-label', 'New quick capture shortcut');
    input.setAttribute(
      'aria-description',
      'Press a key with Ctrl, Alt or the Windows key held. Escape cancels.',
    );
    // Not disabled while a set runs: that would drop focus to the page.
    input.setAttribute('aria-busy', String(recording?.busy ?? false));
    input.addEventListener('keydown', (event) => {
      // Keys typed here belong to the recorder, not to the app's shortcuts.
      event.stopPropagation();
      if (event.key === 'Tab') return;
      event.preventDefault();
      if (event.key === 'Escape') {
        stopRecording(true);
        return;
      }
      if (MODIFIER_KEYS.has(event.key) || event.repeat) return;
      if (recording?.busy) return;
      const accelerator = shortcutFromKeys(event, platform);
      if (accelerator) {
        input.value = shortcutLabel(accelerator, platform);
        choose(accelerator);
        return;
      }
      if (recording) {
        // Built without the AltGr check, to say why it was refused.
        const asTyped = shortcutFromKeys(pick(event), 'darwin');
        recording.message =
          asTyped && takesAltGr(asTyped, platform)
            ? 'Ctrl+Alt with a letter or digit types characters on many keyboards. Add Shift, or try another.'
            : 'Hold Ctrl, Alt or the Windows key with a letter, a digit, Space or F1 to F12.';
        render();
      }
    });
    box.append(
      input,
      action('Turn off', () => choose(null)),
      action('Cancel', () => stopRecording(true)),
    );
    if (recording?.message) {
      const message = document.createElement('p');
      message.className = 'capture-error';
      message.setAttribute('role', 'alert');
      message.textContent = recording.message;
      box.append(message);
    }
    return box;
  }

  function startRecording(): void {
    recording = { message: '', busy: false };
    render();
    root.querySelector<HTMLInputElement>('input')?.focus();
  }

  function render(): void {
    flag();
    const kbd = button.querySelector('kbd');
    if (kbd) {
      const shown = state?.status === 'on';
      kbd.hidden = !shown;
      kbd.textContent = shown ? state!.label.replaceAll('+', ' ') : '';
    }
    button.title =
      state?.status === 'on'
        ? `Add a note or task from any app with ${state.label}`
        : 'Add a note or task';
    // Don't swap the recorder out from under the user while they use it.
    const focused = document.activeElement;
    if (
      recording &&
      !recording.busy &&
      focused instanceof HTMLInputElement &&
      root.contains(focused) &&
      root.querySelector('.capture-recorder')
    ) {
      // Only the message can change while recording; redraw just that.
      const box = root.querySelector('.capture-recorder')!;
      box.querySelector('.capture-error')?.remove();
      if (recording.message) {
        const message = document.createElement('p');
        message.className = 'capture-error';
        message.setAttribute('role', 'alert');
        message.textContent = recording.message;
        box.append(message);
      }
      return;
    }
    const hadFocus =
      root.contains(document.activeElement) ||
      document.activeElement === document.body ||
      refocus;
    refocus = false;
    root.replaceChildren();
    if (!state) {
      root.hidden = true;
      return;
    }
    root.hidden = false;
    root.dataset.status = state.status;
    if (recording) {
      root.append(recorder());
      if (hadFocus) root.querySelector<HTMLInputElement>('input')?.focus();
      return;
    }
    switch (state.status) {
      case 'on':
        root.append(
          text(`Shortcut: ${state.label}`),
          action('Change', startRecording),
        );
        break;
      case 'taken':
        root.append(
          text(
            `${takenBy(state.accelerator!)} uses ${state.label}, so quick capture has no shortcut.`,
          ),
          action('Choose another', startRecording),
        );
        break;
      case 'off':
        root.append(
          text('Quick capture has no shortcut.'),
          action('Set one', startRecording),
        );
        break;
    }
  }

  api.onCaptureShortcut(apply);
  void api
    .getCaptureShortcut()
    .then((initial) => {
      // A pushed state may already be newer.
      state ??= initial;
      render();
    })
    .catch(() => undefined);
}

/** Settings > Quick capture: open it, and its global hotkey. */
export const captureSection: SettingsSection = {
  id: 'capture',
  label: 'Quick capture',
  group: 'General',
  description:
    'Jot down a note or a task from anywhere, without leaving what you are doing.',
  keywords: ['hotkey', 'shortcut', 'capture'],
  settings: [
    {
      label: 'Open quick capture',
      help: 'Jot down a note or a task from anywhere.',
      keywords: ['note', 'inbox'],
      anchor: 'open-capture',
    },
    {
      label: 'Quick capture shortcut',
      help: 'The key that opens quick capture from any app.',
      keywords: ['hotkey', 'global', 'key'],
      anchor: 'capture-shortcut',
    },
  ],
  mount(root, { api, attention }) {
    const open = el(
      'button',
      { id: 'open-capture', type: 'button' },
      el('span', { textContent: 'Open quick capture' }),
      ' ',
      el('kbd', { hidden: true }),
    );
    const line = el('div', { id: 'capture-shortcut', hidden: true });
    root.append(open, line);
    createCapturePanel({
      button: open,
      root: line,
      api,
      platform: windowPlatform(navigator.userAgent),
      onAttention: attention,
    });
  },
};
