import type { Project } from '@ariadne/contracts';
import { armOnce } from './armed-button.ts';
import { button, el } from './dom.ts';
import { paintTile } from './rail/tile-look.ts';

export interface ArchivedListOptions {
  /** Shows the project's pages and tasks, to read them. */
  open(project: Project): void;
  restore(project: Project): void;
  remove(project: Project): void;
}

export interface ArchivedList {
  readonly element: HTMLElement;
  /** Draws `archived` (in rail order); the section hides when none. */
  render(archived: readonly Project[]): void;
}

/**
 * The Projects view's Archived projects: each finished project with Open
 * (its pages and tasks stay readable), Restore (back where it was in the
 * rail) and Delete project, which asks twice.
 */
export function createArchivedList(options: ArchivedListOptions): ArchivedList {
  const heading = el('h2', { textContent: 'Archived projects' });
  heading.id = 'archived-projects-heading';
  const hint = el('p', {
    className: 'hint',
    textContent:
      'Out of the rail, the project lists, Home and search. Their pages and tasks stay: open one to read them, or restore it.',
  });
  const list = el('ul', { className: 'project-list archived-projects' });
  list.setAttribute('aria-labelledby', heading.id);
  const element = el('section', { className: 'archived-section' }, heading);
  element.append(hint, list);

  function item(project: Project): HTMLLIElement {
    const tile = el('span');
    paintTile(tile, project);
    tile.classList.add('project-tile');
    const name = el('span', {
      className: 'archived-name',
      // The tile beside it shows the icon.
      textContent: project.name,
    });
    const open = button('Open', () => options.open(project), {
      title: `Read the pages and tasks of ${project.name}`,
    });
    open.setAttribute('aria-label', `Open ${project.name}`);
    open.dataset.focusKey = `${project.id}:open`;
    const restore = button('Restore', () => options.restore(project), {
      title: 'Put it back in the rail where it was',
    });
    restore.setAttribute('aria-label', `Restore ${project.name}`);
    restore.dataset.focusKey = `${project.id}:restore`;
    const remove = button('Delete project', () => undefined, {
      className: 'project-delete',
    });
    remove.dataset.focusKey = `${project.id}:delete`;
    armOnce(remove, {
      armedText: 'Delete project and run copies? Uncommitted work will be lost',
      onConfirm: () => options.remove(project),
    });
    const head = el(
      'div',
      { className: 'project-head' },
      tile,
      name,
      open,
      restore,
      remove,
    );
    const li = el('li', { className: 'project' }, head);
    li.dataset.id = project.id;
    return li;
  }

  return {
    element,
    render(archived) {
      const sorted = [...archived].sort((a, b) => a.position - b.position);
      list.replaceChildren(...sorted.map(item));
      element.hidden = sorted.length === 0;
    },
  };
}
