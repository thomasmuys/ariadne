import { didAction } from './tips/actions.ts';
import type { ListChange, Page } from '@ariadne/contracts';
import { refreshEditorLabel, refreshPageLinks } from '@ariadne/editor';
import {
  buildTree,
  dropZone,
  keyboardMove,
  moveTarget,
  pagesOf,
  treeRows,
  type MoveTarget,
  type TreeRow,
} from './page-tree.ts';
import { $, LAST_PAGE_KEY, type Shell } from './shell.ts';
import { anyProject } from './archived-projects.ts';
import { FILE_ARCHIVE_COMMAND } from './file-archive/file-archive.ts';
import { createTrashView } from './trash-view.ts';
import { addsRows, followList, withRows } from './list-changes.ts';
import { templateChoices, type TemplateChoice } from './template-menu.ts';
import { createMenuButton } from './menu-button.ts';
import { button, el } from './dom.ts';
import { createVirtualList } from './virtual-list/virtual-list.ts';
import { prependIcon } from './page-icons/icon-label.ts';
import { createPageIconControl } from './page-icons/page-icon-control.ts';
import { latestAnswer, type Asked } from './latest-answer.ts';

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
}

/** Server pages, with titles the user is still typing kept over the stored ones. */
export function withLocalTitle(shell: Shell, page: Page): Page {
  const title = shell.pendingRenames.get(page.id);
  return title === undefined ? page : { ...page, title };
}

/** What changed when pages are shown again. */
interface PagesShown {
  /** Pages were made, restored or removed: daily notes may have too. */
  addedOrRemoved: boolean;
  /** The trash changed. */
  trash: boolean;
}

const MOVE_KEYS = {
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowRight: 'in',
  ArrowLeft: 'out',
} as const;

/**
 * The page tree in the sidebar: listing, opening, adding (also from a
 * template), moving by drag or keyboard, and deleting pages.
 */
export function createPageSidebar(
  shell: Shell,
  { onPagesChanged, onTasksRestored }: PageSidebarOptions,
): PageSidebar {
  const { api, run } = shell;
  const tree = $<HTMLUListElement>('#page-tree');
  const newPageButton = $<HTMLButtonElement>('#new-page');
  const templateButton = $<HTMLButtonElement>('#new-from-template');
  const pageTemplateToggle = $<HTMLButtonElement>('#page-template');
  const empty = $('#empty');
  const titleInput = $<HTMLTextAreaElement>('#page-title');
  const pageIcon = createPageIconControl(shell, onPagesChanged);

  /** Daily note lists asked for; an older one never replaces a newer one. */
  const dailyLists = latestAnswer();
  /** The `order` of the list shown. */
  let dailyShown = 0;

  /** The pages were listed once: changes apply to a whole list. */
  let pagesListed = false;

  async function refresh(): Promise<void> {
    let listed: Page[];
    let before: Asked;
    do {
      before = shell.renames.last();
      listed = await pageChanges.load(() => api.call('pages.list'));
      // A rename landed while the list was on its way: it may be stale.
    } while (before.stale());
    pagesListed = true;
    await showPages(listed, { addedOrRemoved: true, trash: true });
  }

  /**
   * Applies what changes to the tree did (`pages.changed`), a burst at a
   * time: the pages they touched, or the whole list after a missed change.
   */
  const pageChanges = followList<Page>((taken) => {
    if (!shell.connected) return;
    if (taken.reload) {
      run(refresh());
      return;
    }
    // Until the first list lands, it holds these changes.
    if (!pagesListed) return;
    const { rows } = taken;
    run(
      showPages(withRows(shell.pages, rows), {
        addedOrRemoved: rows.removed.length > 0 || addsRows(shell.pages, rows),
        trash: taken.trash,
      }),
    );
  });

  /**
   * Shows `listed` as the pages, keeping titles and icons still being
   * changed here. Daily notes are pages, so they are listed again only when
   * pages were added or removed, and the trash only when it changed.
   */
  async function showPages(
    listed: readonly Page[],
    { addedOrRemoved, trash: trashChanged }: PagesShown,
  ): Promise<void> {
    shell.pages = pageIcon.withPending(
      listed.map((page) => withLocalTitle(shell, page)),
    );
    if (addedOrRemoved) {
      const asked = dailyLists.ask();
      const notes = await api.call('daily.list');
      // An older list that lands after a newer one must not replace it.
      if (asked.order > dailyShown) {
        dailyShown = asked.order;
        shell.dailyNotes = notes;
      }
    }
    renderTree();
    shell.renderDaily();
    onPagesChanged();
    if (trashChanged) run(trash.refresh());
    // Renamed elsewhere: show the new title unless one is being typed here.
    const shown = shell.pages.find((p) => p.id === shell.current?.id);
    if (shown && titleInput.value !== shown.title) {
      titleInput.value = shown.title;
      if (shell.current) refreshEditorLabel(shell.current.editor);
    }
    if (!shell.current && shell.opening === 0) {
      await openFirstShown();
    } else if (!shell.pages.some((p) => p.id === shell.current?.id)) {
      // Deleted elsewhere: there is nothing left to save its edits to.
      await shell.closePage(false);
    }
    for (const session of shell.unsaved) {
      if (!shell.pages.some((p) => p.id === session.id))
        shell.dropSession(session);
    }
    for (const id of shell.pendingRenames.keys()) {
      if (!shell.pages.some((p) => p.id === id))
        shell.pendingRenames.delete(id);
    }
    showEmpty();
    // Pages that link here may have been renamed or deleted.
    if (shell.current) await shell.loadBacklinks();
  }

  /** The tree's rows in order, drawn or not. */
  let rows: TreeRow[] = [];
  /** The row that takes the tree's one tab stop (roving tabindex). */
  let roving: string | undefined;
  let dragged: string | undefined;
  // Long trees draw only the rows in view. The tab stop and a dragged row
  // stay drawn, so Tab and a drop still find them.
  const treeList = createVirtualList<TreeRow>({
    container: tree,
    key: (row) => row.page.id,
    render: renderRow,
    spacer: () => el('li'),
    keep: () => [roving, dragged],
    // A one-line `.row` in sidebar.css, as drawn.
    rowHeight: 29,
  });

  /** The pages the tree lists: the chosen project's, or all in use. */
  const shownPages = () =>
    pagesOf(shell.pages, shell.selectedProject, shell.archivedProjects);

  /** Opens the last page used if the sidebar shows it, else its first page. */
  async function openFirstShown(): Promise<void> {
    const shown = shownPages();
    const last = localStorage.getItem(LAST_PAGE_KEY);
    const first = buildTree(shown, projectOrder())[0]?.page.id;
    const id = shown.some((p) => p.id === last) ? last : first;
    if (id) await shell.openPage(id);
  }

  /** Says there are no pages, or none in the project shown. */
  function showEmpty(): void {
    const shown = shownPages();
    empty.hidden = shown.length > 0 || shell.current !== undefined;
    const project = anyProject(shell, shell.selectedProject);
    empty.textContent = project
      ? `No pages in ${project.name} yet. Choose “New page” to start.`
      : 'No pages yet. Choose “New page” to start.';
  }

  const projectOrder = () => shell.projects.map((project) => project.id);

  function renderTree(): void {
    const hadFocus = tree.contains(document.activeElement);
    rows = treeRows(buildTree(shownPages(), projectOrder()));
    const shown = (id: string | undefined) =>
      rows.find((row) => row.page.id === id)?.page.id;
    roving =
      shown(shell.focusedId) ?? shown(shell.current?.id) ?? rows[0]?.page.id;
    treeList.setItems(rows);
    if (hadFocus && roving) treeList.row(roving)?.focus();
    // Titles may have changed: link chips show the current ones.
    shell.pagesById = new Map(shell.pages.map((page) => [page.id, page]));
    if (shell.current) refreshPageLinks(shell.current.editor);
    showTemplateToggle();
    pageIcon.render();
    // Project names may have loaded since.
    trash.render();
    shell.renderPageProject();
    shell.renderHome();
  }

  /** A page's row; drawn flat, so its level and place are told in ARIA. */
  function renderRow(node: TreeRow): HTMLLIElement {
    const { current } = shell;
    const item = el('li');
    const id = node.page.id;
    item.dataset.id = id;
    item.setAttribute('role', 'treeitem');
    item.tabIndex = id === roving ? 0 : -1;
    item.setAttribute('aria-selected', String(id === current?.id));
    item.setAttribute('aria-level', String(node.level));
    item.setAttribute('aria-posinset', String(node.position));
    item.setAttribute('aria-setsize', String(node.siblings));
    item.style.setProperty('--level', String(node.level));
    if (node.hasChildren) item.setAttribute('aria-expanded', 'true');

    const row = el('div');
    row.className = 'row';
    row.draggable = true;
    row.classList.toggle('selected', id === current?.id);

    const label = el('span');
    label.className = 'label';
    label.textContent = node.page.title || 'Untitled';
    prependIcon(label, node.page.icon);
    row.append(label);
    if (node.page.isTemplate) {
      const badge = el('span');
      badge.className = 'badge';
      badge.textContent = 'Template';
      row.append(badge);
    }
    // With every project shown, a top-level page says which one it is in.
    const project =
      shell.selectedProject === undefined && node.page.parentId === null
        ? shell.projects.find((p) => p.id === node.page.projectId)
        : undefined;
    if (project) {
      const badge = el('span');
      badge.className = 'badge project-badge';
      badge.textContent = project.icon || project.name;
      badge.title = project.name;
      row.append(badge);
    }

    const add = iconButton('+', 'Add a page inside', () => run(createPage(id)));
    const remove = iconButton('×', 'Move to trash', () => run(deletePage(id)));
    row.append(add, remove);

    row.addEventListener('click', (event) => {
      if ((event.target as HTMLElement).closest('button')) return;
      shell.focusedId = id;
      shell.showPages(id);
      didAction('page-opened-from-tree');
      run(shell.openPage(id));
    });
    item.addEventListener('focus', () => {
      shell.focusedId = id;
      setRoving(id);
    });
    item.addEventListener('keydown', (event) => {
      if (event.target !== item) return;
      run(onItemKey(event, id));
    });
    wireDrag(row, id);

    item.append(row);
    return item;
  }

  function iconButton(text: string, label: string, onClick: () => void) {
    const icon = button(text, onClick, {
      className: 'icon',
      // Reached with the keyboard through the tree item's own keys instead.
      tabIndex: -1,
      title: label,
    });
    icon.setAttribute('aria-label', label);
    return icon;
  }

  /** Moves the tree's tab stop to the row of `id`. */
  function setRoving(id: string): void {
    if (roving === id) return;
    const before = roving === undefined ? undefined : treeList.row(roving);
    if (before) before.tabIndex = -1;
    roving = id;
    const row = treeList.row(id);
    if (row) row.tabIndex = 0;
  }

  async function onItemKey(event: KeyboardEvent, id: string): Promise<void> {
    const at = rows.findIndex((row) => row.page.id === id);
    const focusItem = (row: TreeRow | undefined) => {
      if (!row) return;
      event.preventDefault();
      setRoving(row.page.id);
      treeList.reveal(row.page.id)?.focus();
    };

    if (event.altKey && event.key in MOVE_KEYS) {
      event.preventDefault();
      const target = keyboardMove(
        shell.pages,
        id,
        MOVE_KEYS[event.key as keyof typeof MOVE_KEYS],
      );
      if (target) await movePage(id, target);
      return;
    }
    switch (event.key) {
      case 'ArrowDown':
        return focusItem(rows[at + 1]);
      case 'ArrowUp':
        return focusItem(rows[at - 1]);
      case 'Home':
        return focusItem(rows[0]);
      case 'End':
        return focusItem(rows.at(-1));
      case 'Enter':
        event.preventDefault();
        shell.showPages(id);
        didAction('page-opened-from-tree');
        return shell.openPage(id);
      case 'Delete':
        event.preventDefault();
        return deletePage(id);
      case 'Insert':
      case '+':
        event.preventDefault();
        return createPage(id);
    }
  }

  function wireDrag(row: HTMLElement, id: string): void {
    row.addEventListener('dragstart', (event) => {
      dragged = id;
      event.dataTransfer?.setData('text/plain', id);
      if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    });
    row.addEventListener('dragend', () => {
      dragged = undefined;
      clearDropMarks();
    });
    row.addEventListener('dragover', (event) => {
      if (!dragged) return;
      const zone = zoneOf(event, row);
      if (!moveTarget(shell.pages, dragged, id, zone)) return;
      event.preventDefault();
      clearDropMarks();
      row.dataset.drop = zone;
    });
    row.addEventListener('dragleave', () => delete row.dataset.drop);
    row.addEventListener('drop', (event) => {
      event.preventDefault();
      const source = dragged;
      clearDropMarks();
      if (!source) return;
      const target = moveTarget(shell.pages, source, id, zoneOf(event, row));
      if (target) run(movePage(source, target));
    });
  }

  function zoneOf(event: DragEvent, row: HTMLElement) {
    const box = row.getBoundingClientRect();
    return dropZone((event.clientY - box.top) / box.height);
  }

  function clearDropMarks(): void {
    for (const row of tree.querySelectorAll<HTMLElement>('[data-drop]')) {
      delete row.dataset.drop;
    }
  }

  async function createPage(parentId: string | null): Promise<void> {
    const page = await api.call('pages.create', {
      parentId,
      projectId: shell.selectedProject ?? null,
    });
    // The host's change event may have listed it already.
    if (!shell.pages.some((p) => p.id === page.id)) shell.pages.push(page);
    didAction('page-created');
    shell.focusedId = page.id;
    renderTree();
    empty.hidden = true;
    shell.showPages(page.id);
    await shell.openPage(page.id);
    titleInput.focus();
  }

  /** Creates a page from a template at the top level and opens it. */
  async function createFromTemplate(choice: TemplateChoice): Promise<void> {
    if (!choice.template) return createPage(null);
    // The host copies what it has stored: send the template's last edits first.
    if (choice.template.kind === 'page' && !(await shell.saveAll())) {
      throw new Error('Could not save the template; try again in a moment.');
    }
    const { page } = await api.call('pages.createFromTemplate', {
      template: choice.template,
      projectId: shell.selectedProject ?? null,
    });
    // The host's own change event may have listed it already.
    if (!shell.pages.some((p) => p.id === page.id)) shell.pages.push(page);
    shell.focusedId = page.id;
    renderTree();
    empty.hidden = true;
    shell.showPages(page.id);
    await shell.openPage(page.id);
    // The title is the template's: selected, so typing replaces it.
    titleInput.focus();
    titleInput.select();
  }

  /** Shows whether the open page is a template. */
  function showTemplateToggle(): void {
    const page =
      shell.current && shell.pages.find((p) => p.id === shell.current?.id);
    pageTemplateToggle.setAttribute(
      'aria-pressed',
      String(page?.isTemplate === true),
    );
  }

  let templateToggleBusy = false;

  async function toggleTemplate(): Promise<void> {
    const page =
      shell.current && shell.pages.find((p) => p.id === shell.current?.id);
    if (!page || templateToggleBusy) return;
    // One change at a time, so a double click can't send the same flip twice.
    templateToggleBusy = true;
    pageTemplateToggle.disabled = true;
    let updated: Page;
    try {
      updated = await api.call('pages.setTemplate', {
        id: page.id,
        isTemplate: !page.isTemplate,
      });
    } finally {
      templateToggleBusy = false;
      pageTemplateToggle.disabled = !shell.connected;
    }
    // Keep a title typed meanwhile; only the flag changed.
    shell.pages = shell.pages.map((p) =>
      p.id === updated.id ? { ...p, isTemplate: updated.isTemplate } : p,
    );
    renderTree();
    showTemplateToggle();
  }

  async function movePage(id: string, target: MoveTarget): Promise<void> {
    const changed = await api.call('pages.move', { id, ...target });
    didAction('page-moved');
    // A move never changes titles, and a rename may have landed meanwhile.
    const byId = new Map(changed.map((p) => [p.id, p]));
    shell.pages = shell.pages.map((p) => {
      const moved = byId.get(p.id);
      return moved ? { ...moved, title: p.title } : p;
    });
    shell.focusedId = id;
    renderTree();
  }

  /** Moves a page and its subpages to the trash, where it can be restored. */
  async function deletePage(id: string) {
    const page = shell.pages.find((p) => p.id === id);
    const title = (page && withLocalTitle(shell, page).title) || 'Untitled';
    // The trash keeps what the host has: send the last edits and titles first.
    if (!(await shell.saveAll())) {
      throw new Error('Could not save the page; try again in a moment.');
    }
    const { deleted } = await api.call('pages.delete', { id });
    for (const gone of deleted) shell.pendingRenames.delete(gone);
    for (const session of shell.unsaved) {
      if (deleted.includes(session.id)) shell.dropSession(session);
    }
    if (shell.current && deleted.includes(shell.current.id)) {
      await shell.closePage(false);
    }
    // Focus goes to the page that took its place, not to the window.
    const ids = rows.map((row) => row.page.id);
    const at = ids.indexOf(id);
    shell.focusedId = ids
      .slice(at + 1)
      .concat(ids.slice(0, Math.max(at, 0)).reverse())
      .find((other) => !deleted.includes(other));
    await refresh();
    shell.showNotice(
      `Moved “${title}”${deleted.length > 1 ? ' and its subpages' : ''} to the trash. Restore it from Trash at the bottom of the sidebar.`,
    );
  }

  const trash = createTrashView({
    root: $<HTMLDetailsElement>('#trash'),
    api,
    onRestored: async (restored) => {
      await refresh();
      const page = restored.find((p) => p.parentId === null);
      const elsewhere =
        page &&
        shell.selectedProject !== undefined &&
        page.projectId !== shell.selectedProject;
      shell.showNotice(
        elsewhere
          ? `Restored “${page.title || 'Untitled'}” to another project. Choose All projects to see it.`
          : 'Restored from the trash.',
      );
    },
    onTasksRestored: async () => {
      await Promise.all([shell.loadTasks(), onTasksRestored()]);
      onPagesChanged();
      shell.showNotice('Restored from the trash.');
    },
    onError: shell.showError,
    projectName: (id) => anyProject(shell, id)?.name,
    openArchive: () => shell.commands.run(FILE_ARCHIVE_COMMAND),
  });

  newPageButton.addEventListener('click', () => run(createPage(null)));
  shell.commands.add({
    id: 'page.new',
    title: 'New page',
    keywords: ['create', 'add', 'document'],
    enabled: () => shell.connected,
    run: () => run(createPage(null)),
  });
  const templateMenu = createMenuButton({
    button: templateButton,
    menu: $('#template-menu'),
    choices: () =>
      templateChoices(shell.pages.map((page) => withLocalTitle(shell, page))),
    choose: (choice) => run(createFromTemplate(choice)),
  });
  pageTemplateToggle.addEventListener('click', () => run(toggleTemplate()));

  // Tasks deleted or restored, here, by another window or an agent.
  api.onHostEvent((event) => {
    if (
      event.event === 'tasks.changed' &&
      (event.data.trash || !event.data.rows) &&
      shell.connected
    )
      run(trash.refresh());
  });

  return {
    refresh,
    pagesChanged: (change) => pageChanges.add(change),
    renderTree,
    showEmpty,
    openFirstShown,
    movePage,
    refreshTrash: () => trash.refresh(),
    setConnected(connected) {
      newPageButton.disabled = !connected;
      templateButton.disabled = !connected;
      pageTemplateToggle.disabled = !connected || templateToggleBusy;
      pageIcon.setConnected(connected);
      trash.setConnected(connected);
      if (!connected) templateMenu.close();
    },
  };
}
