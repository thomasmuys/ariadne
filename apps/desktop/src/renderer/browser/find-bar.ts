import type {
  BrowserAction,
  BrowserTab,
  FoundInPage,
} from '../../browser-tabs/browser-state.ts';
import { MAX_FIND_LENGTH } from '../../browser-tabs/browser-state.ts';
import { el } from '../dom.ts';
import { iconButton } from '../icons.ts';

export interface FindBar {
  readonly open: boolean;
  /** Opens the bar for the active tab, or puts the cursor back in it. */
  show(): void;
  /** Closes the bar and ends the find; `focusPage` gives the page the keyboard. */
  close(focusPage: boolean): void;
  /** Follows the active tab: shows its matches, and closes for another tab. */
  render(tab: BrowserTab | undefined): void;
}

/** What the bar says about a find's matches. */
export function matchText(found: FoundInPage | undefined): string {
  if (!found) return '';
  if (found.matches === 0) return 'No matches';
  return `${found.active} of ${found.matches}`;
}

/**
 * The find bar under the address bar (Ctrl+F): a field, how many matches
 * there are, previous and next, and close. It finds in one tab; showing
 * another tab or leaving the browser closes it.
 */
export function createFindBar(options: {
  /** The empty, hidden row the bar is drawn in. */
  root: HTMLElement;
  act(action: BrowserAction): void;
  active(): BrowserTab | undefined;
}): FindBar {
  const { root, act, active } = options;
  /** The tab being searched while the bar is open. */
  let tabId: string | undefined;
  let found: FoundInPage | undefined;

  const field = el('input', {
    type: 'text',
    className: 'field browser-find-field',
    placeholder: 'Find in page',
    maxLength: MAX_FIND_LENGTH,
  });
  field.setAttribute('aria-label', 'Find in page');
  field.spellcheck = false;
  field.autocomplete = 'off';
  const count = el('span', { className: 'browser-find-count' });
  count.setAttribute('role', 'status');
  const previous = iconButton('chevronUp', 'Previous match', 'Shift+Enter');
  const next = iconButton('chevronDown', 'Next match', 'Enter');
  const done = iconButton('close', 'Close find', 'Esc');
  root.setAttribute('role', 'search');
  root.setAttribute('aria-label', 'Find in page');
  root.append(field, count, previous, next, done);

  function find(forward: boolean, again: boolean): void {
    const text = field.value;
    if (!tabId || !text) return;
    act({ type: 'find', id: tabId, text, forward, again });
  }

  /** Steps to the next or previous match, starting over if the find ended. */
  const step = (forward: boolean) => find(forward, found !== undefined);

  function draw(): void {
    count.textContent = matchText(found);
    const none = !found?.matches;
    previous.disabled = none;
    next.disabled = none;
  }

  field.addEventListener('input', () => {
    found = undefined;
    draw();
    if (field.value) find(true, false);
    else if (tabId) act({ type: 'stop-find', id: tabId, focusPage: false });
  });
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      step(!event.shiftKey);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close(true);
    }
  });
  previous.addEventListener('click', () => step(false));
  next.addEventListener('click', () => step(true));
  done.addEventListener('click', () => close(true));

  function close(focusPage: boolean): void {
    if (root.hidden) return;
    root.hidden = true;
    if (tabId) act({ type: 'stop-find', id: tabId, focusPage });
    tabId = undefined;
    found = undefined;
    draw();
  }

  return {
    get open() {
      return !root.hidden;
    },
    show() {
      const tab = active();
      if (!tab?.url || tab.error) return;
      if (root.hidden || tab.id !== tabId) {
        close(false);
        root.hidden = false;
        tabId = tab.id;
        // The text of the last find stays, as in other browsers: find it again.
        if (field.value) find(true, false);
      }
      field.focus();
      field.select();
    },
    close,
    render(tab) {
      if (root.hidden) return;
      if (!tab || tab.id !== tabId) {
        close(false);
        return;
      }
      // Matches for older text are on their way out: wait for the new ones.
      found = tab.found?.text === field.value ? tab.found : undefined;
      draw();
    },
  };
}
