import type { Conversation, Page } from '@ariadne/contracts';
import type { LinkQuery, PageLinkMenu } from '@ariadne/editor';
import { createChoiceMenu } from './suggest-menu.ts';
import { iconTitle } from './page-icons/icon-label.ts';

/** Most items the menu lists. */
const MAX_CHOICES = 8;

/** Anything the menu can link to: it has an id, a title and an age. */
interface Titled {
  id: string;
  title: string;
  updatedAt: string;
}

/**
 * Items whose title matches what was typed after `[[`: titles that start
 * with it first, then a word that does, then any match; recently changed
 * first within each. With nothing typed, the most recently changed items.
 */
export function matchItems<T extends Titled>(
  items: readonly T[],
  query: string,
  exclude?: string,
): T[] {
  const wanted = query.trim().toLocaleLowerCase();
  const rank = (title: string): number => {
    if (!wanted) return 0;
    const lower = title.toLocaleLowerCase();
    if (lower.startsWith(wanted)) return 0;
    const at = lower.indexOf(wanted);
    if (at === -1) return -1;
    return /[\p{L}\p{N}]/u.test(lower[at - 1]!) ? 2 : 1;
  };
  return items
    .filter((item) => item.id !== exclude)
    .map((item) => ({ item, rank: rank(item.title || 'Untitled') }))
    .filter(({ rank }) => rank >= 0)
    .sort(
      (a, b) =>
        a.rank - b.rank || b.item.updatedAt.localeCompare(a.item.updatedAt),
    )
    .slice(0, MAX_CHOICES)
    .map(({ item }) => item);
}

/**
 * One row in the menu: a page or a conversation to link, or a new page to
 * create and link.
 */
export type LinkChoice =
  | { kind: 'page'; page: Page }
  | { kind: 'conversation'; conversation: Conversation }
  | { kind: 'create'; title: string };

/**
 * The rows for a query: matching pages and conversations, then "New page"
 * for new text.
 */
export function linkChoices(
  pages: readonly Page[],
  query: string,
  exclude?: string,
  conversations: readonly Conversation[] = [],
): LinkChoice[] {
  const byId = new Map<string, LinkChoice>([
    ...pages.map((page) => [page.id, { kind: 'page', page }] as const),
    ...conversations.map(
      (conversation) =>
        [conversation.id, { kind: 'conversation', conversation }] as const,
    ),
  ]);
  const choices = matchItems([...pages, ...conversations], query, exclude).map(
    (item) => byId.get(item.id)!,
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
  /** Every conversation, most recently active first. */
  conversations: () => readonly Conversation[];
  /** The open page, left out of the list. */
  currentId: () => string | undefined;
  /** Links the chosen page in place of the typed `[[query`. */
  choose: (choice: LinkChoice, query: LinkQuery) => void;
}

/** The list of pages and conversations that opens under `[[` in the editor. */
export function createLinkMenu(
  options: LinkMenuOptions,
): PageLinkMenu & { hide(): void } {
  return createChoiceMenu<LinkChoice>({
    root: options.root,
    label: 'Link to page or conversation',
    choices: (query) =>
      linkChoices(
        options.pages(),
        query,
        options.currentId(),
        options.conversations(),
      ),
    row: (choice) => {
      switch (choice.kind) {
        case 'page':
          return { text: iconTitle(choice.page) };
        case 'conversation':
          return {
            text: choice.conversation.title || 'Untitled',
            hint: 'Conversation',
          };
        case 'create':
          return { text: `New page “${choice.title}”`, className: 'create' };
      }
    },
    emptyText: 'No pages yet. Type a title to create one.',
    choose: options.choose,
  });
}
