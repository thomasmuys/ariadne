import { button, el } from '../dom.ts';

export interface TipCardContent {
  text: string;
  learnMore(): void;
}

/** The quiet hint at the foot of the sidebar, never a dialog. */
export interface TipCard {
  readonly element: HTMLElement;
  /** Whether a tip shows now. */
  readonly showing: boolean;
  show(content: TipCardContent): void;
  /** The user just did what the tip says: it says so, then goes. */
  learned(): void;
  hide(): void;
}

/** How long the card thanks the user before it goes. */
const THANKS_MS = 2500;
/** How long after the card shows its words go in. */
const ANNOUNCE_MS = 50;

export interface TipCardOptions {
  /**
   * Where the keyboard goes when the card hides while it has it and the
   * control it came from no longer shows (the user left that view).
   */
  fallbackFocus?(): HTMLElement | undefined;
}

/**
 * A small card at the foot of the sidebar that says one tip, with Learn
 * more and Got it. It takes no focus and blocks nothing: screen readers
 * hear its words once, as a status, and its buttons are in the tab order.
 */
export function createTipCard(options: TipCardOptions = {}): TipCard {
  const text = el('p', { className: 'tip-text' });
  const status = el('div', {}, text);
  status.setAttribute('role', 'status');
  const learnMore = button('Learn more', () => current?.learnMore(), {
    className: 'quiet small',
  });
  const gotIt = button('Got it', () => hide(), { className: 'small' });
  const actions = el('div', { className: 'tip-actions' }, learnMore, gotIt);
  const element = el(
    'aside',
    { className: 'tip-card', hidden: true },
    el('p', { className: 'tip-label', textContent: 'Tip' }),
    status,
    actions,
  );
  element.setAttribute('aria-label', 'Tip');
  element.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    hide();
  });

  let current: TipCardContent | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** Where the keyboard was before it came to the card, to give it back. */
  let returnTo: HTMLElement | undefined;
  element.addEventListener('focusin', (event) => {
    const from = event.relatedTarget;
    if (from instanceof HTMLElement && !element.contains(from)) returnTo = from;
  });

  function hide(): void {
    clearTimeout(timer);
    // Give the keyboard back to where it was, not to the body.
    const hadFocus = element.contains(document.activeElement);
    current = undefined;
    element.hidden = true;
    if (hadFocus) {
      const back =
        returnTo && shows(returnTo) ? returnTo : options.fallbackFocus?.();
      back?.focus();
    }
    returnTo = undefined;
  }

  return {
    element,
    get showing() {
      return current !== undefined;
    },
    show(content) {
      clearTimeout(timer);
      current = content;
      text.textContent = '';
      actions.hidden = false;
      element.hidden = false;
      // Screen readers announce a status that changes while it shows, not
      // words it already held when it appeared.
      timer = setTimeout(() => (text.textContent = content.text), ANNOUNCE_MS);
    },
    learned() {
      if (!current) return;
      text.textContent = "That's the one. This tip won't show again.";
      actions.hidden = true;
      clearTimeout(timer);
      timer = setTimeout(hide, THANKS_MS);
    },
    hide,
  };
}

/** Whether `element` is on screen: in a hidden view, the keyboard can't go there. */
function shows(element: HTMLElement): boolean {
  return (
    element.isConnected &&
    !element.closest('[hidden]') &&
    element.checkVisibility()
  );
}
