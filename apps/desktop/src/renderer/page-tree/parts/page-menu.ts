import { PAGE_LINK_PREFIX } from '@ariadne/contracts';
import { currentView } from '../../current-view.ts';
import { el } from '../../dom.ts';
import { setIcon } from '../../icons.ts';
import { createMenu, createMenuButton, placeMenu } from '../../menu-button.ts';
import { $ } from '../../shell.ts';
import type { TreeContext } from './context.ts';
import type { TreePageActions } from './page-actions.ts';
import { showPageCounts } from './page-counts.ts';
import { moveDialog } from './move-dialog.ts';
import type { TreeList } from './tree-list.ts';

interface Choice {
  label: string;
  id: string;
  title: string;
  separator?: boolean;
  run(id: string): void | Promise<void>;
}

/** The header, a tree row and Ctrl+K use the same actions, each on its own page. */
export function createPageMenu(
  ctx: TreeContext,
  actions: TreePageActions,
  list: TreeList,
) {
  const { shell } = ctx;
  const article = $('#page');
  const button = $<HTMLButtonElement>('#page-actions');
  setIcon(button, 'more', 'Page actions');
  let closeDialog: (() => void) | undefined;
  const choices: Choice[] = [
    {
      id: 'duplicate',
      label: 'Duplicate',
      title: 'Duplicate page',
      run: actions.duplicate,
    },
    {
      id: 'move',
      label: 'Move to…',
      title: 'Move page to…',
      run(id: string) {
        const page = shell.pagesById.get(id);
        if (page)
          closeDialog = moveDialog(
            shell,
            page,
            (target) => shell.run(actions.movePage(id, target)),
            () => {
              closeDialog = undefined;
              if (document.activeElement === document.body)
                (
                  list.row(id) ??
                  (ctx.roving ? list.row(ctx.roving) : undefined) ??
                  $('#new-page')
                ).focus();
            },
          );
      },
    },
    {
      id: 'copyLink',
      label: 'Copy link',
      title: 'Copy page link',
      async run(id: string) {
        await shell.api.copyText(PAGE_LINK_PREFIX + id);
        shell.showNotice('Page link copied.');
      },
    },
    {
      id: 'trash',
      label: 'Move to trash',
      title: 'Move page to trash',
      separator: true,
      run: actions.deletePage,
    },
  ];
  const run = (choice: Choice, id?: string) => {
    if (id && shell.connected && shell.pagesById.has(id))
      shell.run(Promise.resolve(choice.run(id)));
  };
  for (const choice of choices) {
    shell.commands.add({
      id: 'page.' + choice.id,
      title: choice.title,
      keywords: [choice.label],
      enabled: () =>
        shell.connected &&
        currentView() === 'page' &&
        !article.hidden &&
        !!shell.current,
      run: () => run(choice, shell.current?.id),
    });
  }
  let headerId: string | undefined;
  const menu = el('div', { className: 'menu page-action-menu' });
  button.after(menu);
  const header = createMenuButton({
    button,
    menu,
    label: 'Page actions',
    floating: true,
    opened: () => showPageCounts(menu, shell.current?.editor),
    choices: () => {
      headerId = shell.current?.id;
      return choices;
    },
    choose: (choice) => {
      button.focus();
      run(choice, headerId);
    },
  });
  const rowMenu = treeMenu(ctx, list, choices, run);
  return {
    render() {
      if (header.isOpen && headerId !== shell.current?.id) header.close();
      rowMenu.render();
    },
    setConnected(connected: boolean) {
      button.disabled = !connected;
      if (!connected) {
        header.close();
        rowMenu.close();
        closeDialog?.();
        closeDialog = undefined;
      }
    },
  };
}
function treeMenu(
  ctx: TreeContext,
  list: TreeList,
  choices: Choice[],
  run: (choice: Choice, id: string) => void,
) {
  const { shell, tree } = ctx;
  const element = el('div', { className: 'menu page-action-menu' });
  element.setAttribute('aria-label', 'Page actions');
  document.body.append(element);
  let rowId = '';
  const rowMenu = createMenu({
    menu: element,
    choices: () => choices,
    opener: () => list.row(rowId),
    choose: (choice) => {
      list.row(rowId)?.focus();
      run(choice, rowId);
    },
    closed: () => {
      const row = list.row(rowId);
      if (row && ctx.rows.some((r) => r.page.id === rowId && r.hasChildren))
        row.setAttribute('aria-expanded', 'true');
      else row?.removeAttribute('aria-expanded');
    },
  });
  function open(event: MouseEvent | KeyboardEvent) {
    const row = (event.target as Element).closest<HTMLElement>(
      '[role="treeitem"]',
    );
    if (!row?.dataset.id || !shell.connected) return;
    event.preventDefault();
    rowMenu.close(false);
    rowId = row.dataset.id;
    row.focus();
    rowMenu.open();
    placeMenu(element, row, event instanceof MouseEvent ? event : undefined);
  }
  tree.addEventListener('contextmenu', open);
  tree.addEventListener('keydown', (event) => {
    if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10'))
      open(event);
  });
  return {
    render() {
      if (rowMenu.isOpen && !list.row(rowId)) rowMenu.close(false);
    },
    close: () => rowMenu.close(true),
  };
}
