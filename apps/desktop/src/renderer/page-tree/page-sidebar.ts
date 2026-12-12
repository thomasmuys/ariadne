import type { ListChange, Page } from '@ariadne/contracts';
import { refreshPageLinks } from '@ariadne/editor';
import { $, type Shell } from '../shell.ts';
import { importCsv } from '../databases/import-csv.ts';
import { templateChoices } from '../template-menu.ts';
import { createMenuButton } from '../menu-button.ts';
import { createPageIconControl } from '../page-icons/page-icon-control.ts';
import { createPageFlag } from '../page-flags.ts';
import {
  createDatabasePage,
  type DatabasePage,
} from '../databases/database-page.ts';
import { onLinkNames } from '../databases/link-names.ts';
import { icon } from '../icons.ts';
import { withLocalTitle } from './local-title.ts';
import { buildTree, rowShowing, treeRows, type MoveTarget } from './tree.ts';
import type { TreeContext } from './parts/context.ts';
import { createPageMenu } from './parts/page-menu.ts';
import { createPageActions } from './parts/page-actions.ts';
import {
  createPageListing,
  projectOrder,
  shownPages,
} from './parts/listing.ts';
import { createSidebarTrash } from './parts/sidebar-trash.ts';
import { createTreeList } from './parts/tree-list.ts';

export interface PageSidebarOptions {
  /** Called when pages were listed, renamed or deleted, for favourites. */
  onPagesChanged(): void;
  /** Called after tasks came back from the trash: the task view lists them. */
  onTasksRestored(): Promise<void>;
}

export interface PageSidebar {
  refresh(): Promise<void>;
  /** Takes a `pages.changed` event: what a change did to the tree. */
  pagesChanged(change: ListChange<Page>): void;
  renderTree(): void;
  showEmpty(): void;
  openFirstShown(): Promise<void>;
  movePage(id: string, target: MoveTarget): Promise<void>;
  /** Enables the page buttons while the host is connected. */
  setConnected(connected: boolean): void;
  /** Lists the trash again, after this window deleted or restored tasks. */
  refreshTrash(): Promise<void>;
  /** What page editors need to draw databases inside pages. */
  readonly editorOptions: DatabasePage['editorOptions'];
}

/**
 * The page tree in the sidebar: listing, opening, adding (also from a
 * template), moving by drag or keyboard, and deleting pages.
 */
export function createPageSidebar(
  shell: Shell,
  { onPagesChanged, onTasksRestored }: PageSidebarOptions,
): PageSidebar {
  const newPageButton = $<HTMLButtonElement>('#new-page');
  const templateButton = $<HTMLButtonElement>('#new-from-template');
  templateButton.replaceChildren(icon('chevronDown'));
  const pageIcon = createPageIconControl(shell, onPagesChanged);
  const templateFlag = createPageFlag({
    shell,
    button: $<HTMLButtonElement>('#page-template'),
    flag: 'isTemplate',
    store: (id, isTemplate) =>
      shell.api.call('pages.setTemplate', { id, isTemplate }),
  });
  const databasePage = createDatabasePage(shell);
  // Tasks loaded or changed: relation chips read their titles again.
  onLinkNames(() => databasePage.render());
  const ctx: TreeContext = {
    shell,
    tree: $<HTMLUListElement>('#page-tree'),
    empty: $('#empty'),
    titleInput: $<HTMLTextAreaElement>('#page-title'),
    rows: [],
    roving: undefined,
    dragged: undefined,
  };
  const listing = createPageListing(ctx, {
    withPending: (pages) => pageIcon.withPending(pages),
    renderTree,
    refreshTrash: () => trash.refresh(),
    onPagesChanged,
  });
  const actions = createPageActions(ctx, {
    renderTree,
    refresh: listing.refresh,
  });
  const treeList = createTreeList(ctx, actions);
  const pageMenu = createPageMenu(ctx, actions, treeList);
  const trash = createSidebarTrash(shell, {
    refresh: listing.refresh,
    onPagesChanged,
    onTasksRestored,
  });

  function renderTree(): void {
    const hadFocus = ctx.tree.contains(document.activeElement);
    const rows = treeRows(buildTree(shownPages(ctx), projectOrder(ctx)));
    ctx.rows = rows;
    const shown = (id: string | undefined) => rowShowing(rows, shell.pages, id);
    ctx.roving =
      shown(shell.focusedId) ?? shown(shell.current?.id) ?? rows[0]?.page.id;
    treeList.setRows();
    pageMenu.render();
    if (hadFocus && ctx.roving) treeList.row(ctx.roving)?.focus();
    // Titles may have changed: link chips show the current ones.
    shell.pagesById = new Map(shell.pages.map((page) => [page.id, page]));
    if (shell.current) refreshPageLinks(shell.current.editor);
    templateFlag.render();
    databasePage.render();
    pageIcon.render();
    // Project names may have loaded since.
    trash.render();
    shell.renderPageProject();
    shell.renderHome();
  }

  newPageButton.addEventListener('click', () =>
    shell.run(actions.createPage(null)),
  );
  shell.commands.add({
    id: 'page.new',
    title: 'New page',
    keywords: ['create', 'add', 'document'],
    enabled: () => shell.connected,
    run: () => shell.run(actions.createPage(null)),
  });
  const templateMenu = createMenuButton({
    button: templateButton,
    menu: $('#template-menu'),
    choices: () =>
      templateChoices(shell.pages.map((page) => withLocalTitle(shell, page))),
    choose: (choice) =>
      shell.run(
        choice.importCsv
          ? importCsv(shell)
          : actions.createFromTemplate(choice),
      ),
  });
  shell.commands.add({
    id: 'database.importCsv',
    title: 'Import CSV as a database',
    keywords: ['csv', 'spreadsheet', 'import', 'table', 'database'],
    enabled: () => shell.connected,
    run: () => shell.run(importCsv(shell)),
  });

  return {
    refresh: listing.refresh,
    pagesChanged: listing.pagesChanged,
    renderTree,
    showEmpty: listing.showEmpty,
    openFirstShown: listing.openFirstShown,
    movePage: actions.movePage,
    refreshTrash: () => trash.refresh(),
    editorOptions: databasePage.editorOptions,
    setConnected(connected) {
      newPageButton.disabled = !connected;
      templateButton.disabled = !connected;
      templateFlag.setConnected(connected);
      databasePage.setConnected(connected);
      pageIcon.setConnected(connected);
      pageMenu.setConnected(connected);
      trash.setConnected(connected);
      if (!connected) templateMenu.close();
    },
  };
}
