// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type { CaptureShortcutState } from '../../capture-shortcut.ts';
import {
  createCommandRegistry,
  type CommandKey,
} from '../commands/registry.ts';
import { createShortcutSheet } from './shortcut-sheet.ts';

const ON: CaptureShortcutState = {
  accelerator: 'Alt+Shift+Space',
  label: 'Alt+Shift+Space',
  status: 'on',
};

function setUp(
  capture: CaptureShortcutState | Promise<CaptureShortcutState> = ON,
) {
  document.body.innerHTML = '<button id="before">Tasks</button>';
  const keys = new Map<CommandKey, () => void>();
  const commands = createCommandRegistry((key, run) => keys.set(key, run));
  commands.add({ id: 'ai.toggle', title: 'Ask AI', key: 'j', run: vi.fn() });
  let tell: ((state: CaptureShortcutState) => void) | undefined;
  const changeCapture = vi.fn();
  const sheet = createShortcutSheet({
    commands,
    api: {
      getCaptureShortcut: () => Promise.resolve(capture),
      onCaptureShortcut: (listener) => {
        tell = listener;
        return () => undefined;
      },
    },
    mac: false,
    changeCapture,
  });
  document.body.append(sheet.element);
  const before = document.querySelector<HTMLButtonElement>('#before')!;
  before.focus();
  return {
    sheet,
    before,
    changeCapture,
    press: (key: CommandKey) => keys.get(key)?.(),
    tell: (state: CaptureShortcutState) => tell?.(state),
  };
}

/** The keys on the row that says `what`, as a person reads them. */
function keysFor(what: string): string | undefined {
  const row = [...document.querySelectorAll('.shortcut-row')].find(
    (candidate) => candidate.querySelector('dt')?.textContent === what,
  );
  return row?.querySelector('dd')?.textContent ?? undefined;
}

const escape = () =>
  document.activeElement?.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
  );

describe('shortcut sheet', () => {
  it('opens on Ctrl+/ with the keys of every command that has one', async () => {
    const { sheet, press } = setUp();
    press('/');
    expect(sheet.open).toBe(true);
    expect(document.activeElement?.textContent).toBe('Keyboard shortcuts');
    expect(keysFor('Ask AI')).toBe('CtrlJ');
    expect(keysFor('Show keyboard shortcuts')).toBe('Ctrl/');
    expect(keysFor('Hide or show the sidebar')).toBe('Ctrl\\');
    await vi.waitFor(() =>
      expect(keysFor('Quick capture: add a note or task from any app')).toBe(
        'AltShiftSpaceChange',
      ),
    );
  });

  it('closes on Escape and on Ctrl+/ again, giving focus back', () => {
    const { sheet, before, press } = setUp();
    press('/');
    escape();
    expect(sheet.open).toBe(false);
    expect(document.activeElement).toBe(before);
    press('/');
    press('/');
    expect(sheet.open).toBe(false);
    expect(document.activeElement).toBe(before);
  });

  it('leaves the rest of the window out of reach while open', () => {
    const { before, press } = setUp();
    press('/');
    expect(before.inert).toBe(true);
    escape();
    expect(before.inert).toBe(false);
  });

  it('leads to where the quick capture hotkey is changed', async () => {
    const { sheet, press, changeCapture } = setUp();
    press('/');
    const change = await vi.waitFor(() => {
      const found = document.querySelector<HTMLButtonElement>(
        '[aria-label="Change the quick capture shortcut"]',
      );
      expect(found).not.toBeNull();
      return found!;
    });
    change.click();
    expect(sheet.open).toBe(false);
    expect(changeCapture).toHaveBeenCalledTimes(1);
  });

  it('follows the hotkey when it changes, and says when it is off', async () => {
    const { press, tell } = setUp();
    press('/');
    const what = 'Quick capture: add a note or task from any app';
    await vi.waitFor(() => expect(keysFor(what)).toContain('Space'));
    tell({ accelerator: null, label: '', status: 'off' });
    expect(keysFor(`${what} (no shortcut set)`)).toBe('Change');
  });

  it('does not open over another dialog', () => {
    const { sheet, press } = setUp();
    const other = document.createElement('div');
    other.className = 'dialog-backdrop';
    document.body.append(other);
    press('/');
    expect(sheet.open).toBe(false);
  });

  it('keeps a pushed hotkey over an older answer that lands after it', async () => {
    let answer: (state: CaptureShortcutState) => void = () => undefined;
    const { press, tell } = setUp(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    press('/');
    tell({ accelerator: null, label: '', status: 'off' });
    answer(ON);
    await Promise.resolve();
    await Promise.resolve();
    expect(
      keysFor(
        'Quick capture: add a note or task from any app (no shortcut set)',
      ),
    ).toBe('Change');
  });

  it('keeps the Change button when the hotkey answer changes nothing', async () => {
    const { press } = setUp();
    press('/');
    const what = 'Quick capture: add a note or task from any app';
    await vi.waitFor(() => expect(keysFor(what)).toContain('Space'));
    const change = document.querySelector('[data-change] button');
    press('/');
    press('/');
    await Promise.resolve();
    await Promise.resolve();
    expect(document.querySelector('[data-change] button')).not.toBe(change);
    // A redraw on open is fine; within one opening the button stays.
    const kept = document.querySelector('[data-change] button');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(document.querySelector('[data-change] button')).toBe(kept);
  });

  it('leaves focus to the window when where it was has gone', () => {
    const { before, press } = setUp();
    press('/');
    before.hidden = true;
    escape();
    expect(document.activeElement).not.toBe(before);
  });
});
