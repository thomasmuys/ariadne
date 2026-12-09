import type { Page } from '@ariadne/contracts';
import type { LinkQuery, PageLinkMenu } from '@ariadne/editor';

/** Most pages the menu lists. */
const MAX_CHOICES = 8;

/**
 * Pages whose title matches what was typed after `[[`: titles that start
 * with it first, then a word that does, then any match; recently edited
 * first within each. With nothing typed, the most recently edited pages.
 */
export function matchPages(
  pages: readonly Page[],
  query: string,
  exclude?: string,
): Page[] {
  const wanted = query.trim().toLocaleLowerCase();
  const rank = (title: string): number => {
    if (!wanted) return 0;
    const lower = title.toLocaleLowerCase();
    if (lower.startsWith(wanted)) return 0;
    const at = lower.indexOf(wanted);
    if (at === -1) return -1;
    return /[\p{L}\p{N}]/u.test(lower[at - 1]!) ? 2 : 1;
  };
  return pages
    .filter((page) => page.id !== exclude)
    .map((page) => ({ page, rank: rank(page.title || 'Untitled') }))
    .filter(({ rank }) => rank >= 0)
    .sort(
      (a, b) =>
        a.rank - b.rank || b.page.updatedAt.localeCompare(a.page.updatedAt),
    )
    .slice(0, MAX_CHOICES)
    .map(({ page }) => page);
}

/** One row in the menu: a page to link, or a new page to create and link. */
export type LinkChoice =
  { kind: 'page'; page: Page } | { kind: 'create'; title: string };

/** The rows for a query: matching pages, then "New page" for new text. */
export function linkChoices(
  pages: readonly Page[],
  query: string,
  exclude?: string,
): LinkChoice[] {
  const choices: LinkChoice[] = matchPages(pages, query, exclude).map(
    (page) => ({ kind: 'page', page }),
  );
  const title = query.trim();
  const exact = pages.some(
    (page) => page.title.toLocaleLowerCase() === title.toLocaleLowerCase(),
  );
  if (title && !exact) choices.push({ kind: 'create', title });
  return choices;
}

export interface LinkMenuOptions {
  root: HTMLElement;
  /** Every page, with titles still being typed. */
  pages: () => readonly Page[];
  /** The open page, left out of the list. */
  currentId: () => string | undefined;
  /** Links the chosen page in place of the typed `[[query`. */
  choose: (choice: LinkChoice, query: LinkQuery) => void;
}

/**
 * The list of pages that opens under `[[` in the editor. The editor keeps
 * focus; arrow keys, Enter and Tab reach the list through `onKey`.
 */
export function createLinkMenu(
  options: LinkMenuOptions,
): PageLinkMenu & { hide(): void } {
  const { root } = options;
  root.setAttribute('role', 'listbox');
  root.setAttribute('aria-label', 'Link to page');
  // The editor keeps focus, even when the list's scrollbar is dragged.
  root.addEventListener('mousedown', (event) => event.preventDefault());
  let query: LinkQuery | undefined;
  let choices: LinkChoice[] = [];
  let active = 0;

  const hide = () => {
    query = undefined;
    choices = [];
    root.hidden = true;
    root.replaceChildren();
  };

  const choose = (index: number) => {
    const choice = choices[index];
    const at = query;
    if (!choice || !at) return;
    hide();
    options.choose(choice, at);
  };

  const render = () => {
    root.replaceChildren(
      ...choices.map((choice, index) => {
        const item = document.createElement('li');
        item.setAttribute('role', 'option');
        item.setAttribute('aria-selected', String(index === active));
        if (choice.kind === 'page') {
          item.textContent = choice.page.title || 'Untitled';
        } else {
          item.classList.add('create');
          item.textContent = `New page “${choice.title}”`;
        }
        // mousedown, not click: the editor must keep focus and selection.
        item.addEventListener('mousedown', () => choose(index));
        return item;
      }),
    );
    if (choices.length === 0) {
      const none = document.createElement('li');
      none.className = 'none';
      none.textContent = 'No pages yet. Type a title to create one.';
      root.append(none);
    }
    root.querySelector('[aria-selected="true"]')?.scrollIntoView?.({
      block: 'nearest',
    });
  };

  const place = (rect: LinkQuery['rect']) => {
    // Under the [[, kept inside the window.
    const width = Math.min(320, window.innerWidth - 16);
    root.style.left = `${Math.max(8, Math.min(rect.left, window.innerWidth - width - 8))}px`;
    root.style.top = `${rect.bottom + 4}px`;
    root.style.width = `${width}px`;
  };

  return {
    hide,
    onQuery(next) {
      if (!next) return hide();
      const changed = next.query !== query?.query;
      query = next;
      choices = linkChoices(options.pages(), next.query, options.currentId());
      if (changed || active >= choices.length) active = 0;
      root.hidden = false;
      place(next.rect);
      render();
    },
    onKey(event) {
      if (!query) return false;
      switch (event.key) {
        case 'ArrowDown':
          active = choices.length ? (active + 1) % choices.length : 0;
          render();
          return true;
        case 'ArrowUp':
          active = choices.length
            ? (active - 1 + choices.length) % choices.length
            : 0;
          render();
          return true;
        case 'Enter':
        case 'Tab':
          if (choices.length === 0) return false;
          choose(active);
          return true;
        default:
          return false;
      }
    },
  };
}
