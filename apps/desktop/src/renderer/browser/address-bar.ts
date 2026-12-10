import type {
  BrowserAction,
  BrowserTab,
} from '../../browser-tabs/browser-state.ts';

export interface AddressBar {
  /**
   * Shows the active tab's address, unless the user typed one that is not
   * sent yet; `otherTab` drops typed text, since it was for the tab before.
   */
  render(tab: BrowserTab | undefined, otherTab: boolean): void;
}

/**
 * The address field: Enter loads what was typed in the active tab (or a new
 * one), Escape puts the tab's address back, and pushes from main never
 * replace text that is being typed.
 */
export function wireAddressBar(
  dom: { address: HTMLInputElement; bar: HTMLFormElement },
  handlers: {
    act(action: BrowserAction): void;
    active(): BrowserTab | undefined;
  },
): AddressBar {
  const { address, bar } = dom;
  const { act, active } = handlers;
  /** The address was typed in and not yet sent: pushes must not replace it. */
  let editing = false;

  address.addEventListener('input', () => (editing = true));
  address.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !editing) return;
    editing = false;
    address.value = active()?.url ?? '';
    address.select();
  });
  bar.addEventListener('submit', (event) => {
    event.preventDefault();
    const text = address.value.trim();
    if (!text) return;
    editing = false;
    const id = active()?.id;
    act(id ? { type: 'navigate', id, text } : { type: 'open', text });
  });

  return {
    render(tab, otherTab) {
      address.disabled = !tab;
      if (otherTab) editing = false;
      if (!editing) address.value = tab?.url ?? '';
    },
  };
}
