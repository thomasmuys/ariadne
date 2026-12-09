import type { Page } from '@ariadne/contracts';
import type { LinkQuery, PageLinkMenu } from '@ariadne/editor';
import { createChoiceMenu } from './suggest-menu.ts';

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

/** The list of pages that opens under `[[` in the editor. */
export function createLinkMenu(
  options: LinkMenuOptions,
): PageLinkMenu & { hide(): void } {
  return createChoiceMenu<LinkChoice>({
    root: options.root,
    label: 'Link to page',
    choices: (query) =>
      linkChoices(options.pages(), query, options.currentId()),
    row: (choice) =>
      choice.kind === 'page'
        ? { text: choice.page.title || 'Untitled' }
        : { text: `New page “${choice.title}”`, className: 'create' },
    emptyText: 'No pages yet. Type a title to create one.',
    choose: options.choose,
  });
}
