import type { SiteSuggestion } from '@ariadne/contracts';
import { el } from '../dom.ts';
import { createSuggestionList } from '../suggestion-list.ts';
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

/** A suggestion's row: its title, its address and whether it is a bookmark. */
function drawSite(row: SiteSuggestion): HTMLElement[] {
  return [
    el('span', {
      className: 'browser-suggestion-title',
      textContent: row.title || shortUrl(row.url),
    }),
    el('span', {
      className: 'browser-suggestion-url',
      textContent: shortUrl(row.url),
    }),
    ...(row.bookmarked
      ? [el('span', { className: 'browser-suggestion-tag' }, 'Bookmark')]
      : []),
  ];
}

/**
 * Suggestions under the address bar: bookmarks, then pages from history,
 * that match what was typed (`createSuggestionList`).
 */
export function createAddressSuggestions(
  options: AddressSuggestionsOptions,
): AddressSuggestions {
  options.list.id ||= 'browser-suggestions';
  const list = createSuggestionList<SiteSuggestion>({
    input: options.input,
    list: options.list,
    suggest: options.suggest,
    draw: drawSite,
    choose: (row) => options.choose(row.url),
  });
  return { ...list, highlighted: () => list.highlighted()?.url };
}
