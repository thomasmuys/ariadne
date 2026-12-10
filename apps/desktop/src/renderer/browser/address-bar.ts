import type { SiteSuggestion } from '@ariadne/contracts';
import type {
  BrowserAction,
  BrowserTab,
} from '../../browser-tabs/browser-state.ts';
import { createAddressSuggestions } from './address-suggestions.ts';

export interface AddressBar {
  /**
   * Shows the active tab's address, unless the user typed one that is not
   * sent yet; `otherTab` drops typed text, since it was for the tab before.
   */
  render(tab: BrowserTab | undefined, otherTab: boolean): void;
}

/**
 * The address field: Enter loads what was typed in the active tab (or a new
 * one), or the suggestion picked with the arrows; Escape closes the
 * suggestions, then puts the tab's address back. Pushes from main never
 * replace text that is being typed.
 */
export function wireAddressBar(
  dom: {
    address: HTMLInputElement;
    bar: HTMLFormElement;
    suggestions: HTMLUListElement;
  },
  handlers: {
    act(action: BrowserAction): void;
    active(): BrowserTab | undefined;
    /** Bookmarks and visited pages matching what was typed. */
    suggest(text: string): Promise<SiteSuggestion[]>;
  },
): AddressBar {
  const { address, bar } = dom;
  const { act, active } = handlers;
  /** The address was typed in and not yet sent: pushes must not replace it. */
  let editing = false;

  const go = (text: string) => {
    editing = false;
    suggestions.close();
    const id = active()?.id;
    act(id ? { type: 'navigate', id, text } : { type: 'open', text });
  };
  const suggestions = createAddressSuggestions({
    input: address,
    list: dom.suggestions,
    suggest: handlers.suggest,
    choose: (url) => {
      address.value = url;
      go(url);
    },
  });

  address.addEventListener('input', () => {
    editing = true;
    suggestions.update();
  });
  address.addEventListener('blur', () => suggestions.close());
  address.addEventListener('keydown', (event) => {
    // The bar's popovers have search fields of their own, and a form with
    // more than one field and no submit button never submits on Enter.
    if (event.key === 'Enter' && !event.isComposing) {
      event.preventDefault();
      bar.requestSubmit();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (suggestions.move(event.key === 'ArrowDown' ? 1 : -1)) {
        event.preventDefault();
      }
      return;
    }
    if (event.key !== 'Escape') return;
    if (!dom.suggestions.hidden) {
      event.preventDefault();
      suggestions.close();
      return;
    }
    if (!editing) return;
    editing = false;
    address.value = active()?.url ?? '';
    address.select();
  });
  bar.addEventListener('submit', (event) => {
    event.preventDefault();
    const picked = suggestions.highlighted();
    if (picked) address.value = picked;
    const text = picked ?? address.value.trim();
    if (text) go(text);
  });

  return {
    render(tab, otherTab) {
      address.disabled = !tab;
      if (otherTab) {
        editing = false;
        suggestions.close();
      }
      if (!editing) address.value = tab?.url ?? '';
    },
  };
}
