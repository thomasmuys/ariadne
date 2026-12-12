import { pagePlace, type PageCopyUndo, type Page } from '@ariadne/contracts';
import { currentView } from '../../current-view.ts';
import { didAction } from '../../tips/actions.ts';
import type { TemplateChoice } from '../../template-menu.ts';
import { trashPage } from '../trash-page.ts';
import { nextFocus, type MoveTarget } from '../tree.ts';
import type { PageActions, TreeContext } from './context.ts';

/** Adding, moving and trashing pages from the tree. */
export interface TreePageActions extends PageActions {
  duplicate(id: string): Promise<void>;
  /** Creates a page from a template at the top level and opens it. */
  createFromTemplate(choice: TemplateChoice): Promise<void>;
}

export function createPageActions(
  ctx: TreeContext,
  { renderTree, refresh }: { renderTree(): void; refresh(): Promise<void> },
): TreePageActions {
  const { shell } = ctx;
  const { api } = shell;

  /** Lists a page the host made, and opens it with its title focused. */
  async function openNew(page: Page): Promise<void> {
    // The host's change event may have listed it already.
    if (!shell.pages.some((p) => p.id === page.id)) shell.pages.push(page);
    shell.focusedId = page.id;
    renderTree();
    ctx.empty.hidden = true;
    shell.showPages(page.id);
    await shell.openPage(page.id);
    if (shell.current?.id === page.id) ctx.titleInput.focus();
  }

  async function createPage(parentId: string | null): Promise<void> {
    const page = await api.call('pages.create', {
      parentId,
      projectId: shell.selectedProject ?? null,
    });
    didAction('page-created');
    await openNew(page);
  }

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
    await openNew(page);
    // The title is the template's: selected, so typing replaces it.
    ctx.titleInput.select();
  }

  async function duplicate(id: string): Promise<void> {
    const current = shell.current;
    const opened = shell.opens.last();
    const view = currentView();
    if (!(await shell.saveAll()))
      throw new Error('Could not save the page. Try again in a moment.');
    const { page, undo } = await api.call('pages.duplicate', { id });
    if (
      current === shell.current &&
      !opened.stale() &&
      view === currentView()
    ) {
      await openNew(page);
      if (shell.current?.id === page.id) ctx.titleInput.select();
    }
    shell.showNotice(`Created “${page.title}”.`, {
      label: 'Undo',
      run: () => shell.run(undoDuplicate(page.id, undo)),
    });
  }

  async function undoDuplicate(id: string, undo: PageCopyUndo) {
    await trashPage(shell, id, undo);
    await refresh();
  }

  async function movePage(id: string, target: MoveTarget): Promise<void> {
    const page = shell.pagesById.get(id);
    if (!page) return;
    const before = pagePlace(shell.pages, page);
    const moved = await move(id, target);
    if (!moved) return;
    const elsewhere =
      shell.selectedProject !== undefined &&
      moved.projectId !== shell.selectedProject;
    shell.showNotice(
      `Moved “${page.title || 'Untitled'}”.${elsewhere ? ' Choose All projects to see it in the list.' : ''}`,
      {
        label: 'Undo',
        run: () => shell.run(undoMove()),
      },
    );
    async function undoMove() {
      const now = shell.pagesById.get(id);
      if (
        !now ||
        now.parentId !== moved?.parentId ||
        now.position !== moved.position ||
        now.projectId !== moved.projectId
      )
        throw new Error('This page has moved again.');
      await move(id, before);
    }
  }

  async function move(id: string, target: MoveTarget) {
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
    return byId.get(id);
  }

  /** Moves a page and its subpages to the trash, where it can be restored. */
  async function deletePage(id: string): Promise<void> {
    const { title, deleted } = await trashPage(shell, id);
    // Focus goes to the page that took its place, not to the window.
    shell.focusedId = nextFocus(ctx.rows, id, deleted);
    await refresh();
    shell.showNotice(
      `Moved “${title}”${deleted.length > 1 ? ' and its subpages' : ''} to the trash. Restore it from Trash at the bottom of the sidebar.`,
      {
        label: 'Undo',
        run: () => shell.run(api.call('pages.untrash', { id }).then(refresh)),
      },
    );
  }

  return { createPage, createFromTemplate, duplicate, movePage, deletePage };
}
