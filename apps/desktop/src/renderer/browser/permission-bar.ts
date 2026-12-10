import type {
  BrowserAction,
  BrowserTab,
} from '../../browser-tabs/browser-state.ts';
import {
  promptText,
  siteName,
  type PermissionPrompt,
  type PromptAnswer,
} from '../../browser-tabs/site-permissions.ts';
import { button, el } from '../dom.ts';
import { iconButton } from '../icons.ts';
import { createSharePicker, type SharePicker } from './share-picker.ts';

export interface PermissionBar {
  /** Shows the active tab's question, if it has one. */
  render(tab: BrowserTab | undefined): void;
}

/**
 * The bar under the address bar where a page asks to use the camera,
 * microphone, notifications, location or clipboard: Allow, Block, or close
 * to answer later. A page that asks to share the screen gets a list of
 * screens and windows instead, and Share. It redraws only for another
 * question, so a push from main never replaces a button being pressed,
 * and it never takes focus.
 */
export function createPermissionBar(options: {
  /** The empty, hidden row the bar is drawn in. */
  root: HTMLElement;
  act(action: BrowserAction): void;
  /** Where the keyboard goes once the bar hides under it. */
  afterAnswer(): void;
}): PermissionBar {
  const { root, act } = options;
  root.setAttribute('role', 'region');
  root.setAttribute('aria-label', 'Permission request');
  const text = el('p', { className: 'browser-permission-text' });
  // Said once when a question shows, without moving the keyboard.
  text.setAttribute('role', 'status');
  const allow = button('Allow', () => answer('allow'), {
    className: 'small',
  });
  const block = button('Block', () => answer('block'), {
    className: 'small',
  });
  const share = button('Share', () => answer('allow'), {
    className: 'small primary',
  });
  const later = iconButton('close', 'Not now');
  later.addEventListener('click', () => answer('dismiss'));
  root.append(text, allow, block, share, later);
  root.hidden = true;

  /** The question on show, with the tab it is on. */
  let shown: { tab: string; prompt: PermissionPrompt } | undefined;
  /** The screens and windows to pick from, while a page asks to share one. */
  let picker: SharePicker | undefined;
  showPicker(undefined);

  function answer(given: PromptAnswer): void {
    if (!shown) return;
    const source = picker?.picked();
    if (picker && given === 'allow' && !source) return;
    const hadFocus = root.contains(document.activeElement);
    act({
      type: 'permission',
      id: shown.tab,
      prompt: shown.prompt.id,
      answer: given,
      ...(source ? { source } : {}),
    });
    clear();
    if (hadFocus) options.afterAnswer();
  }

  function clear(): void {
    shown = undefined;
    root.hidden = true;
    showPicker(undefined);
  }

  /** Swaps the list of screens and windows for `sources`' (or none). */
  function showPicker(sources: PermissionPrompt['share']): void {
    picker?.root.remove();
    picker?.dispose();
    picker = sources
      ? createSharePicker(sources, () => (share.disabled = false))
      : undefined;
    // Last, so the keyboard meets it after the buttons, as it is drawn.
    if (picker) root.append(picker.root);
    allow.hidden = !!picker;
    block.hidden = !!picker;
    share.hidden = !picker;
    share.disabled = true;
  }

  return {
    render(tab) {
      const prompt = tab?.permission;
      if (!tab || !prompt) {
        if (shown) clear();
        return;
      }
      if (shown?.tab === tab.id && shown.prompt.id === prompt.id) return;
      shown = { tab: tab.id, prompt };
      // Shown before the words change, so screen readers hear the change.
      root.hidden = false;
      showPicker(prompt.share);
      const site = el('strong', { textContent: siteName(prompt.origin) });
      const wants = prompt.share
        ? 'see a screen or window. Pick one to share'
        : promptText(prompt.kinds);
      text.replaceChildren(site, ` wants to ${wants}.`);
    },
  };
}
