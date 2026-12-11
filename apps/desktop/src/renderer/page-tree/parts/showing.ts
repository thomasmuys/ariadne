import type { ListChange, Page } from '@ariadne/contracts';
import { refreshEditorLabel } from '@ariadne/editor';
import { anyProject } from '../../archived-projects.ts';
import { latestAnswer, type Asked } from '../../latest-answer.ts';
import { addsRows, followList, withRows } from '../../list-changes.ts';
import { LAST_PAGE_KEY } from '../../shell.ts';
import { withLocalTitle } from '../local-title.ts';
import { buildTree, pagesOf } from '../tree.ts';
import type { TreeContext } from './context.ts';

/** What changed when pages are shown again. */
interface PagesShown {
  /** Pages were made, restored or removed: daily notes may have too. */
  addedOrRemoved: boolean;
  /** The trash changed. */
  trash: boolean;
}

/** Listing the pages and following changes to them. */
export interface PageShowing {
  refresh(): Promise<void>;
  /** Takes a `pages.changed` event: what a change did to the tree. */
  pagesChanged(change: ListChange<Page>): void;
  /** Says there are no pages, or none in the project shown. */
  showEmpty(): void;
  /** Opens the last page used if the sidebar shows it, else its first page. */
  openFirstShown(): Promise<void>;
}

export interface ShowingDeps {
  /** Titles and icons still being changed here, kept over listed ones. */
  withPending(pages: Page[]): Page[];
  renderTree(): void;
  /** Lists the trash again. */
  refreshTrash(): Promise<void>;
  onPagesChanged(): void;
}

export function createPageShowing(
  ctx: TreeContext,
  deps: ShowingDeps,
): PageShowing {
  const { shell } = ctx;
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
      listed = await pageChanges.load(() => shell.api.call('pages.list'));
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
      shell.run(refresh());
      return;
    }
    // Until the first list lands, it holds these changes.
    if (!pagesListed) return;
    const { rows } = taken;
    shell.run(
      showPages(withRows(shell.pages, rows), {
        addedOrRemoved: rows.removed.length > 0 || addsRows(shell.pages, rows),
        trash: taken.trash,
      }),
    );
  });

  async function listDailyNotes(): Promise<void> {
    const asked = dailyLists.ask();
    const notes = await shell.api.call('daily.list');
    // An older list that lands after a newer one must not replace it.
    if (asked.order > dailyShown) {
      dailyShown = asked.order;
      shell.dailyNotes = notes;
    }
  }

  /**
   * Shows `listed` as the pages, keeping titles and icons still being
   * changed here. Daily notes are pages, so they are listed again only when
   * pages were added or removed, and the trash only when it changed.
   */
  async function showPages(
    listed: readonly Page[],
    { addedOrRemoved, trash }: PagesShown,
  ): Promise<void> {
    shell.pages = deps.withPending(
      listed.map((page) => withLocalTitle(shell, page)),
    );
    if (addedOrRemoved) await listDailyNotes();
    deps.renderTree();
    shell.renderDaily();
    deps.onPagesChanged();
    if (trash) shell.run(deps.refreshTrash());
    // Renamed elsewhere: show the new title unless one is being typed here.
    const shown = shell.pages.find((p) => p.id === shell.current?.id);
    if (shown && ctx.titleInput.value !== shown.title) {
      ctx.titleInput.value = shown.title;
      if (shell.current) refreshEditorLabel(shell.current.editor);
    }
    if (!shell.current && shell.opening === 0) {
      await openFirstShown();
    } else if (!shell.pages.some((p) => p.id === shell.current?.id)) {
      // Deleted elsewhere: there is nothing left to save its edits to.
      await shell.closePage(false);
    }
    forgetGonePages();
    showEmpty();
    // Pages that link here may have been renamed or deleted.
    if (shell.current) await shell.loadBacklinks();
  }

  /** Drops unsaved edits and typed titles of pages that are gone. */
  function forgetGonePages(): void {
    const known = (id: string) => shell.pages.some((p) => p.id === id);
    for (const session of shell.unsaved) {
      if (!known(session.id)) shell.dropSession(session);
    }
    for (const id of shell.pendingRenames.keys()) {
      if (!known(id)) shell.pendingRenames.delete(id);
    }
  }

  async function openFirstShown(): Promise<void> {
    const shown = shownPages(ctx);
    const last = localStorage.getItem(LAST_PAGE_KEY);
    const first = buildTree(shown, projectOrder(ctx))[0]?.page.id;
    const id = shown.some((p) => p.id === last) ? last : first;
    if (id) await shell.openPage(id);
  }

  function showEmpty(): void {
    ctx.empty.hidden =
      shownPages(ctx).length > 0 || shell.current !== undefined;
    const project = anyProject(shell, shell.selectedProject);
    ctx.empty.textContent = project
      ? `No pages in ${project.name} yet. Choose “New page” to start.`
      : 'No pages yet. Choose “New page” to start.';
  }

  return {
    refresh,
    pagesChanged: (change) => pageChanges.add(change),
    showEmpty,
    openFirstShown,
  };
}

/** The pages the tree lists: the chosen project's, or all in use. */
export function shownPages({ shell }: TreeContext): Page[] {
  return pagesOf(shell.pages, shell.selectedProject, shell.archivedProjects);
}

/** Project ids in rail order, which top-level pages follow. */
export function projectOrder({ shell }: TreeContext): string[] {
  return shell.projects.map((project) => project.id);
}
