import type { SiteSuggestion } from '@ariadne/contracts';
import { el } from '../dom.ts';
import { shortUrl } from './site-menu.ts';

export interface AddressSuggestionsOptions {
  /** The address field, which becomes the list's combobox. */
  input: HTMLInputElement;
  /** The list under it. */
  list: HTMLUListElement;
  /** Bookmarks and visited pages that match what was typed. */
  suggest(text: string): Promise<SiteSuggestion[]>;
  /** The user picked a suggestion with the mouse. */
  choose(url: string): void;
}

export interface AddressSuggestions {
  /** Looks for suggestions for what is typed now, after a short pause. */
  update(): void;
  /** Hides the list and drops any search on its way. */
  close(): void;
  /** Moves the highlight down (1) or up (-1); false when the list is closed. */
  move(step: 1 | -1): boolean;
  /** The highlighted suggestion's address, if one is. */
  highlighted(): string | undefined;
}

/** How long typing waits before suggestions are looked for. */
const SUGGEST_DELAY_MS = 80;

/**
 * Suggestions under the address bar: bookmarks, then pages from history,
 * that match what was typed. Arrows highlight one for Enter; nothing is
 * highlighted until they do, so Enter alone always goes where was typed,
 * whatever the list shows by then.
 */
export function createAddressSuggestions(
  options: AddressSuggestionsOptions,
): AddressSuggestions {
  const { input, list } = options;
  list.id ||= 'browser-suggestions';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Suggestions');
  list.hidden = true;
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', list.id);
  input.setAttribute('aria-expanded', 'false');
  let rows: SiteSuggestion[] = [];
  let active = -1;
  let sequence = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function render(): void {
    list.replaceChildren(
      ...rows.map((row, index) => {
        const item = el(
          'li',
          { id: `${list.id}-${index}` },
          el('span', {
            className: 'browser-suggestion-title',
            textContent: row.title || shortUrl(row.url),
          }),
          el('span', {
            className: 'browser-suggestion-url',
            textContent: shortUrl(row.url),
          }),
        );
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', String(index === active));
        if (row.bookmarked) {
          item.append(
            el('span', { className: 'browser-suggestion-tag' }, 'Bookmark'),
          );
        }
        // mousedown, so the field keeps focus until the page loads.
        item.addEventListener('mousedown', (event) => {
          event.preventDefault();
          close();
          options.choose(row.url);
        });
        return item;
      }),
    );
    const open = rows.length > 0;
    list.hidden = !open;
    input.setAttribute('aria-expanded', String(open));
    const current = list.children[active];
    if (current) {
      input.setAttribute('aria-activedescendant', current.id);
      current.scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  }

  function close(): void {
    clearTimeout(timer);
    sequence++;
    if (rows.length === 0 && list.hidden) return;
    rows = [];
    active = -1;
    render();
  }

  function update(): void {
    const text = input.value.trim();
    // What shows was for the text before: Enter must not go there now.
    close();
    if (!text) return;
    const mine = ++sequence;
    timer = setTimeout(() => {
      options.suggest(text).then(
        (found) => {
          if (mine !== sequence || document.activeElement !== input) return;
          rows = found;
          active = -1;
          render();
        },
        // Suggestions are a help: typing and Enter work without them.
        () => undefined,
      );
    }, SUGGEST_DELAY_MS);
  }

  return {
    update,
    close,
    move(step) {
      if (rows.length === 0) return false;
      // Past either end goes back to what was typed.
      const next = active + step;
      active = next < -1 ? rows.length - 1 : next >= rows.length ? -1 : next;
      render();
      return true;
    },
    highlighted: () => rows[active]?.url,
  };
}
