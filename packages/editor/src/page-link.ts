import { PageId, PAGE_LINK_PREFIX } from '@ariadne/contracts';
import { Extension, type Editor, type Range } from '@tiptap/core';
import { insertLinkChip, linkChipNode, refreshLinkChips } from './link-chip.ts';
import {
  dismissSuggest,
  suggestKey,
  suggestOpen,
  suggestPlugin,
  type SuggestMenu,
  type SuggestQuery,
} from './suggest.ts';

/** Name of the node for a link to another page. */
export const PAGE_LINK_NODE = 'pageLink';

/**
 * A link to another page, shown as a chip with that page's current title.
 * `title` keeps the title it had when linked, for a page that is gone.
 */
export const PageLink = linkChipNode({
  name: PAGE_LINK_NODE,
  idAttribute: 'pageId',
  dataAttribute: 'page-link',
  className: 'page-link',
  valid: (id): id is string => PageId.safeParse(id).success,
  goneText: 'Deleted page',
  goneTitle: 'This page was deleted',
  openTitle: 'Open page',
});

/** A link copied from the page menu becomes a chip in this workspace. */
export function pastePageLink(
  editor: Editor,
  data: DataTransfer | null,
  titleOf: ((id: string) => string | undefined) | undefined,
): boolean {
  const text = data?.getData('text/plain').trim();
  if (!text?.startsWith(PAGE_LINK_PREFIX)) return false;
  const id = text.slice(PAGE_LINK_PREFIX.length);
  const title = PageId.safeParse(id).success ? titleOf?.(id) : undefined;
  return (
    title !== undefined &&
    insertPageLink(editor, editor.state.selection, { id, title })
  );
}

/** Shows every chip's current title again, after pages were renamed. */
export function refreshPageLinks(editor: Editor): void {
  refreshLinkChips(editor, PAGE_LINK_NODE);
}

/** Replaces `range` (the typed `[[query`) with a link to a page. */
export function insertPageLink(
  editor: Editor,
  range: Range,
  page: { id: string; title: string },
): boolean {
  return insertLinkChip(editor, range, PAGE_LINK_NODE, {
    pageId: page.id,
    title: page.title,
  });
}

// ── Typing [[ ───────────────────────────────────────────────────────────────

/** What the user is typing after `[[`, and where. */
export type LinkQuery = SuggestQuery;
export type PageLinkMenu = SuggestMenu;

const menuKey = suggestKey('pageLinkMenu');

/** Longest query; past this, `[[` is just text. */
const MAX_QUERY = 100;
/** `[[` and what follows it, up to the cursor; chips (U+FFFC) end it. */
const OPEN = /\[\[([^[\]\n\ufffc]*)$/;

/** The `[[query` before the cursor, if the cursor is in plain text. */
export function findLinkQuery(
  textBefore: string,
  cursor: number,
): { query: string; range: Range } | undefined {
  const match = OPEN.exec(textBefore.slice(-(MAX_QUERY + 2)));
  if (!match) return undefined;
  return {
    query: match[1]!,
    range: { from: cursor - match[0].length, to: cursor },
  };
}

/**
 * Watches for `[[` in text and hands the query to `menu`, which shows the
 * pages to pick from and calls `insertPageLink` with the choice.
 */
export const PageLinkSuggest = Extension.create<{
  menu: PageLinkMenu | undefined;
}>({
  name: 'pageLinkSuggest',

  addOptions() {
    return { menu: undefined };
  },

  addProseMirrorPlugins() {
    const menu = this.options.menu;
    return menu ? [suggestPlugin(menuKey, findLinkQuery, menu)] : [];
  },
});

/** Closes the `[[` menu, as Escape does, until a new `[[` is typed. */
export function dismissLinkMenu(editor: Editor): void {
  dismissSuggest(editor, menuKey);
}

/** True while the `[[` menu is open in this editor. */
export function linkMenuOpen(editor: Editor): boolean {
  return suggestOpen(editor, menuKey);
}
