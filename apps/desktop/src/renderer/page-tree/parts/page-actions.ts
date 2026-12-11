import type { Page } from '@ariadne/contracts';
import { didAction } from '../../tips/actions.ts';
import type { TemplateChoice } from '../../template-menu.ts';
import { withLocalTitle } from '../local-title.ts';
import { nextFocus, type MoveTarget } from '../tree.ts';
import type { PageActions, TreeContext } from './context.ts';

/** Adding, moving and trashing pages from the tree. */
export interface TreePageActions extends PageActions {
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
    ctx.titleInput.focus();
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
  async function deletePage(id: string): Promise<void> {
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
    shell.focusedId = nextFocus(ctx.rows, id, deleted);
    await refresh();
    shell.showNotice(
      `Moved “${title}”${deleted.length > 1 ? ' and its subpages' : ''} to the trash. Restore it from Trash at the bottom of the sidebar.`,
    );
  }

  return { createPage, createFromTemplate, movePage, deletePage };
}
