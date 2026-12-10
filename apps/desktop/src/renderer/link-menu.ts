import type { Conversation, Page } from '@ariadne/contracts';
import type { LinkQuery, PageLinkMenu } from '@ariadne/editor';
import { createChoiceMenu } from './suggest-menu.ts';
import { iconTitle } from './page-icons/icon-label.ts';
import type { LinkableMessage } from './mail/mail-links.ts';
import { senderName, subjectLine } from './mail/sender.ts';

/** Most items the menu lists. */
const MAX_CHOICES = 8;

/** Most mail messages among them. */
const MAX_MAIL_CHOICES = 3;

/** Anything the menu can link to: it has an id, a title and an age. */
interface Titled {
  id: string;
  title: string;
  updatedAt: string;
  /** More text it is found by after its title, such as a sender. */
  also?: string;
}

/**
 * Items whose title matches what was typed after `[[`: titles that start
 * with it first, then a word that does, then any match, then items found by
 * their other text; recently changed first within each. With nothing typed,
 * the most recently changed items.
 */
export function matchItems<T extends Titled>(
  items: readonly T[],
  query: string,
  exclude?: string,
): T[] {
  const wanted = query.trim().toLocaleLowerCase();
  const rank = ({ title, also = '' }: Titled): number => {
    if (!wanted) return 0;
    const lower = (title || 'Untitled').toLocaleLowerCase();
    if (lower.startsWith(wanted)) return 0;
    const at = lower.indexOf(wanted);
    if (at !== -1) return /[\p{L}\p{N}]/u.test(lower[at - 1]!) ? 2 : 1;
    return also.toLocaleLowerCase().includes(wanted) ? 3 : -1;
  };
  return items
    .filter((item) => item.id !== exclude)
    .map((item) => ({ item, rank: rank(item) }))
    .filter(({ rank }) => rank >= 0)
    .sort(
      (a, b) =>
        a.rank - b.rank || b.item.updatedAt.localeCompare(a.item.updatedAt),
    )
    .slice(0, MAX_CHOICES)
    .map(({ item }) => item);
}

/**
 * One row in the menu: a page, conversation or mail message to link, or a
 * new page to create and link.
 */
export type LinkChoice =
  | { kind: 'page'; page: Page }
  | { kind: 'conversation'; conversation: Conversation }
  | { kind: 'mail'; message: LinkableMessage }
  | { kind: 'create'; title: string };

/** What the menu can link to. */
export interface Linkable {
  pages: readonly Page[];
  conversations?: readonly Conversation[];
  /** Messages in the inbox, found only once something is typed. */
  mail?: readonly LinkableMessage[];
  /** The open page, left out. */
  exclude?: string | undefined;
}

/**
 * The rows for a query: matching pages and conversations, then messages
 * (by subject or sender), then "New page" for new text.
 */
export function linkChoices(
  query: string,
  { pages, conversations = [], mail = [], exclude }: Linkable,
): LinkChoice[] {
  const title = query.trim();
  const items = new Map<Titled, LinkChoice>([
    ...pages.map((page) => [page, { kind: 'page', page }] as const),
    ...conversations.map(
      (conversation) =>
        [conversation, { kind: 'conversation', conversation }] as const,
    ),
  ]);
  // Mail is many and newer than most pages: listed only when looked for,
  // after the pages and conversations that match, and a few at most.
  const messages = new Map<Titled, LinkChoice>(
    (title ? mail : []).map((message) => [
      {
        id: message.messageId,
        title: subjectLine(message.subject),
        updatedAt: message.date,
        also: `${message.from.name} ${message.from.address}`,
      },
      { kind: 'mail', message },
    ]),
  );
  const mailFound = matchItems([...messages.keys()], query).slice(
    0,
    MAX_MAIL_CHOICES,
  );
  const found = [
    ...matchItems([...items.keys()], query, exclude)
      .slice(0, MAX_CHOICES - mailFound.length)
      .map((item) => items.get(item)!),
    ...mailFound.map((item) => messages.get(item)!),
  ];
  const exact = pages.some(
    (page) => page.title.toLocaleLowerCase() === title.toLocaleLowerCase(),
  );
  if (title && !exact) found.push({ kind: 'create', title });
  return found;
}

export interface LinkMenuOptions {
  root: HTMLElement;
  /** Every page, with titles still being typed. */
  pages: () => readonly Page[];
  /** Every conversation, most recently active first. */
  conversations: () => readonly Conversation[];
  /** The inbox's messages that pages can link to, newest first. */
  mail: () => readonly LinkableMessage[];
  /** The open page, left out of the list. */
  currentId: () => string | undefined;
  /** Links the chosen item in place of the typed `[[query`. */
  choose: (choice: LinkChoice, query: LinkQuery) => void;
}

/** The list of pages, conversations and mail that opens under `[[` in the editor. */
export function createLinkMenu(
  options: LinkMenuOptions,
): PageLinkMenu & { hide(): void } {
  return createChoiceMenu<LinkChoice>({
    root: options.root,
    label: 'Link to page, conversation or mail',
    choices: (query) =>
      linkChoices(query, {
        pages: options.pages(),
        conversations: options.conversations(),
        mail: options.mail(),
        exclude: options.currentId(),
      }),
    row: (choice) => {
      switch (choice.kind) {
        case 'page':
          return { text: iconTitle(choice.page) };
        case 'conversation':
          return {
            text: choice.conversation.title || 'Untitled',
            hint: 'Conversation',
          };
        case 'mail':
          return {
            text: subjectLine(choice.message.subject),
            hint: `Mail from ${senderName(choice.message)}`,
          };
        case 'create':
          return { text: `New page “${choice.title}”`, className: 'create' };
      }
    },
    emptyText: 'No pages yet. Type a title to create one.',
    choose: options.choose,
  });
}
