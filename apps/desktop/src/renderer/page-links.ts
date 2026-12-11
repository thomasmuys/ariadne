import { didAction } from './tips/actions.ts';
import { fileUrl, type Page, type PageRef } from '@ariadne/contracts';
import {
  findLinkQuery,
  insertConversationLink,
  insertMailLink,
  type Editor,
  insertPageLink,
  type LinkCardDetails,
  type LinkQuery,
  type PageEditorOptions,
} from '@ariadne/editor';
import {
  createLinkMenu,
  type LinkChoice,
  type LinkMenuOptions,
} from './link-menu.ts';
import { subjectLine } from './mail/sender.ts';
import { openLinksOnClick } from './link-clicks.ts';
import { $, type Shell } from './shell.ts';
import { el } from './dom.ts';
import { prependIcon } from './page-icons/icon-label.ts';
import { latestAnswer } from './latest-answer.ts';

export interface PageLinks {
  /** What the page editor needs for links, link cards and web embeds. */
  readonly editorOptions: Pick<
    PageEditorOptions,
    'linkMenu' | 'pageTitle' | 'pageIcon' | 'previewLink' | 'openWebPage'
  >;
  /** The `[[` menu that links to another page. */
  readonly linkMenu: ReturnType<typeof createLinkMenu>;
  /** A page's title as link chips show it, or undefined once it is deleted. */
  pageTitle(id: string): string | undefined;
  /** What a link card shows, fetched by the host. */
  previewLink(url: string): Promise<LinkCardDetails | undefined>;
  /** Fetches and shows the pages that link to the open page. */
  loadBacklinks(): Promise<void>;
  showBacklinks(backlinks: PageRef[]): void;
}

/**
 * Links in the open page: web links and their cards, web embeds' "Open in
 * tab", links to other pages, conversations and mail made with `[[`, and the
 * list of pages that link to the open one.
 */
export function createPageLinks(
  shell: Shell,
  items: Pick<LinkMenuOptions, 'conversations' | 'mail'>,
): PageLinks {
  const { api, run } = shell;
  const editorElement = $('#editor');
  const empty = $('#empty');
  const backlinksSection = $('#backlinks');
  const backlinksList = $<HTMLUListElement>('#backlinks ul');

  async function previewLink(url: string) {
    try {
      const preview = await api.call('links.preview', { url });
      return {
        url: preview.url,
        title: preview.title,
        description: preview.description,
        siteName: preview.siteName,
        image: preview.image ? fileUrl(preview.image) : '',
      };
    } catch {
      return undefined; // The card keeps showing the plain address.
    }
  }

  openLinksOnClick(
    editorElement,
    (url) => void api.openWebLink(url).catch(shell.showError),
  );

  const linkMenu = createLinkMenu({
    root: $('#link-menu'),
    pages: () => shell.pages,
    ...items,
    currentId: () => shell.current?.id,
    choose: (choice, query) => {
      didAction('page-link-added');
      run(linkTo(choice, query));
    },
  });

  /** Puts a chip for the chosen item where `[[query` was typed. */
  async function linkTo(choice: LinkChoice, query: LinkQuery): Promise<void> {
    const session = shell.current;
    if (!session) return;
    let page: Page | undefined;
    if (choice.kind === 'page') {
      page = choice.page;
    } else if (choice.kind === 'create') {
      const created = await api.call('pages.create', {
        parentId: null,
        title: choice.title,
      });
      page = created;
      // The host's change event may have listed it already.
      if (!shell.pages.some((p) => p.id === created.id))
        shell.pages.push(created);
      shell.renderTree();
      empty.hidden = true;
    }
    if (shell.current !== session) return;
    const { editor } = session;
    insertChip(editor, linkRange(editor, query), choice, page);
  }

  const backlinkLists = latestAnswer();

  async function loadBacklinks(): Promise<void> {
    const asked = backlinkLists.ask();
    const id = shell.current?.id;
    if (!id) return showBacklinks([]);
    // Offline: keep what is shown; reconnecting refreshes it.
    if (!shell.connected) return;
    let backlinks: PageRef[];
    try {
      ({ backlinks } = await api.call('pages.links', { id }));
    } catch {
      // Deleted meanwhile, or the host went away: keep what is shown.
      return;
    }
    if (asked.stale() || shell.current?.id !== id) return;
    showBacklinks(backlinks);
  }

  function showBacklinks(backlinks: PageRef[]): void {
    backlinksSection.hidden = backlinks.length === 0;
    backlinksList.replaceChildren(
      ...backlinks.map(({ id, title }) => {
        const item = el('li');
        const button = el('button');
        button.type = 'button';
        button.textContent =
          shell.pendingRenames.get(id) ?? (title || 'Untitled');
        prependIcon(button, shell.pagesById.get(id)?.icon ?? '');
        button.addEventListener('click', () => {
          shell.focusedId = id;
          run(shell.openPage(id));
        });
        item.append(button);
        return item;
      }),
    );
  }

  const openWebPage = webPageOpener(shell);
  const pageTitle = (id: string) => shell.pagesById.get(id)?.title;
  const pageIcon = (id: string) => shell.pagesById.get(id)?.icon ?? '';
  return {
    editorOptions: { linkMenu, pageTitle, pageIcon, previewLink, openWebPage },
    linkMenu,
    pageTitle,
    previewLink,
    loadBacklinks,
    showBacklinks,
  };
}

/** Puts the chip for `choice` at `range`; a page chosen or just made is `page`. */
function insertChip(
  editor: Editor,
  range: { from: number; to: number },
  choice: LinkChoice,
  page: Page | undefined,
): void {
  if (choice.kind === 'conversation') {
    insertConversationLink(editor, range, choice.conversation);
  } else if (choice.kind === 'mail') {
    const { messageId, subject } = choice.message;
    insertMailLink(editor, range, { messageId, subject: subjectLine(subject) });
  } else if (page) {
    insertPageLink(editor, range, page);
  }
}

/**
 * Where to put the chip. Creating a page takes a moment, and typing or
 * another window may have moved the text: find the `[[` at the cursor
 * again, or link at the cursor.
 */
function linkRange(
  editor: Editor,
  query: LinkQuery,
): { from: number; to: number } {
  const { selection } = editor.state;
  const { $from } = selection;
  const again = $from.parent.isTextblock
    ? findLinkQuery(
        $from.parent.textBetween(0, $from.parentOffset, undefined, '\ufffc'),
        $from.pos,
      )
    : undefined;
  return selection.empty && again?.query.startsWith(query.query)
    ? again.range
    : { from: selection.from, to: selection.to };
}

/**
 * Opens an address in a new browser tab, and shows the tabs unless the user
 * moved on to another page meanwhile.
 */
function webPageOpener(shell: Shell): (url: string) => void {
  return (url) => {
    const from = shell.current;
    shell.api
      .browserAction({ type: 'open', text: url })
      .then(() => {
        if (shell.current === from) shell.showView('browser');
      })
      .catch(shell.showError);
  };
}
