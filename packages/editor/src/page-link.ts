import { PageId } from '@ariadne/contracts';
import { Extension, Node, type Editor, type Range } from '@tiptap/core';
import { NodeSelection } from '@tiptap/pm/state';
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

const pageId = (value: unknown) =>
  PageId.safeParse(value).success ? (value as string) : undefined;

export interface PageLinkOptions {
  /** A page's current title, or undefined when it no longer exists. */
  pageTitle: (id: string) => string | undefined;
  /** Opens a linked page. */
  openPage: (id: string) => void;
}

interface PageLinkStorage {
  /** Draws every chip again, after titles changed. */
  refresh: Set<() => void>;
}

/**
 * A link to another page, shown as a chip with that page's current title.
 * `title` keeps the title it had when linked, for a page that is gone.
 */
export const PageLink = Node.create<PageLinkOptions, PageLinkStorage>({
  name: PAGE_LINK_NODE,
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,

  addOptions() {
    return { pageTitle: () => undefined, openPage: () => {} };
  },

  addStorage() {
    return { refresh: new Set() };
  },

  addAttributes() {
    return {
      pageId: { default: '' },
      title: { default: '' },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'a[data-page-link]',
        // Ahead of the Link mark, which also matches <a>.
        priority: 60,
        getAttrs: (element) => {
          const id = pageId(element.getAttribute('data-page-link'));
          return id ? { pageId: id, title: element.textContent ?? '' } : false;
        },
      },
    ];
  },

  renderHTML({ node }) {
    // Copied chips carry the page's current title.
    const id = String(node.attrs.pageId);
    const title = this.options.pageTitle(id) ?? String(node.attrs.title);
    return [
      'a',
      { class: 'page-link', 'data-page-link': id },
      title || 'Untitled',
    ];
  },

  renderText({ node }) {
    return (
      this.options.pageTitle(String(node.attrs.pageId)) ??
      String(node.attrs.title)
    );
  },

  addNodeView() {
    return ({ node: initial }) => {
      let node = initial;
      const dom = document.createElement('a');
      dom.className = 'page-link';
      dom.contentEditable = 'false';
      const draw = () => {
        const id = String(node.attrs.pageId);
        dom.dataset.pageLink = id;
        const title = this.options.pageTitle(id);
        dom.classList.toggle('missing', title === undefined);
        dom.textContent =
          title === undefined
            ? String(node.attrs.title) || 'Deleted page'
            : title || 'Untitled';
        dom.title = title === undefined ? 'This page was deleted' : 'Open page';
      };
      draw();
      // A click opens the page; selecting it to move or delete stays on the
      // keyboard, where Enter opens it.
      dom.addEventListener('click', (event) => {
        if (event.button !== 0) return;
        event.preventDefault();
        const id = pageId(node.attrs.pageId);
        if (id && this.options.pageTitle(id) !== undefined) {
          this.options.openPage(id);
        }
      });
      this.storage.refresh.add(draw);
      return {
        dom,
        update: (next) => {
          if (next.type !== node.type) return false;
          node = next;
          draw();
          return true;
        },
        destroy: () => this.storage.refresh.delete(draw),
      };
    };
  },

  addKeyboardShortcuts() {
    return {
      Enter: ({ editor }) => {
        const { selection } = editor.state;
        if (
          !(selection instanceof NodeSelection) ||
          selection.node.type.name !== PAGE_LINK_NODE
        ) {
          return false;
        }
        const id = pageId(selection.node.attrs.pageId);
        if (id && this.options.pageTitle(id) !== undefined) {
          this.options.openPage(id);
        }
        return true;
      },
    };
  },
});

/** Shows every chip's current title again, after pages were renamed. */
export function refreshPageLinks(editor: Editor): void {
  const storage = (
    editor.storage as unknown as Record<string, PageLinkStorage | undefined>
  )[PAGE_LINK_NODE];
  for (const draw of storage?.refresh ?? []) draw();
}

/** Replaces `range` (the typed `[[query`) with a link to a page. */
export function insertPageLink(
  editor: Editor,
  range: Range,
  page: { id: string; title: string },
): boolean {
  return editor
    .chain()
    .focus()
    .insertContentAt(range, [
      { type: PAGE_LINK_NODE, attrs: { pageId: page.id, title: page.title } },
      { type: 'text', text: ' ' },
    ])
    .run();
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
