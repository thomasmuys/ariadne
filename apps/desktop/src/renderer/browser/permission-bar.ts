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

export interface PermissionBar {
  /** Shows the active tab's question, if it has one. */
  render(tab: BrowserTab | undefined): void;
}

/**
 * The bar under the address bar where a page asks to use the camera,
 * microphone, notifications, location or clipboard: Allow, Block, or close
 * to answer later. It redraws only for another question, so a push from
 * main never replaces a button being pressed, and it never takes focus.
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
  const later = iconButton('close', 'Not now');
  later.addEventListener('click', () => answer('dismiss'));
  root.append(text, allow, block, later);
  root.hidden = true;

  /** The question on show, with the tab it is on. */
  let shown: { tab: string; prompt: PermissionPrompt } | undefined;

  function answer(given: PromptAnswer): void {
    if (!shown) return;
    const hadFocus = root.contains(document.activeElement);
    act({
      type: 'permission',
      id: shown.tab,
      prompt: shown.prompt.id,
      answer: given,
    });
    shown = undefined;
    root.hidden = true;
    if (hadFocus) options.afterAnswer();
  }

  return {
    render(tab) {
      const prompt = tab?.permission;
      if (!tab || !prompt) {
        shown = undefined;
        root.hidden = true;
        return;
      }
      if (shown?.tab === tab.id && shown.prompt.id === prompt.id) return;
      shown = { tab: tab.id, prompt };
      // Shown before the words change, so screen readers hear the change.
      root.hidden = false;
      const site = el('strong', { textContent: siteName(prompt.origin) });
      text.replaceChildren(site, ` wants to ${promptText(prompt.kinds)}.`);
    },
  };
}
