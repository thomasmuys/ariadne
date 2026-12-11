import { el } from '../../dom.ts';
import { iconButton, type IconName } from '../../icons.ts';
import { prependIcon } from '../../page-icons/icon-label.ts';
import { rowCount } from '../../databases/row-list.ts';
import type { Shell } from '../../shell.ts';
import type { TreeRow } from '../tree.ts';

/** What a row does when clicked, and what its buttons do. */
export interface RowHandlers {
  open(id: string): void;
  add(id: string): void;
  remove(id: string): void;
  /** Wires the row's drag and drop. */
  drag(row: HTMLElement, id: string): void;
  /** A key pressed on the row's tree item. */
  key(event: KeyboardEvent, id: string): void;
  /** The tree item took focus. */
  focus(id: string): void;
}

/** A page's row; drawn flat, so its level and place are told in ARIA. */
export function renderTreeRow(
  shell: Shell,
  node: TreeRow,
  roving: string | undefined,
  on: RowHandlers,
): HTMLLIElement {
  const id = node.page.id;
  const selected = id === shell.current?.id;
  const item = el('li');
  item.dataset.id = id;
  item.setAttribute('role', 'treeitem');
  item.tabIndex = id === roving ? 0 : -1;
  item.setAttribute('aria-selected', String(selected));
  item.setAttribute('aria-level', String(node.level));
  item.setAttribute('aria-posinset', String(node.position));
  item.setAttribute('aria-setsize', String(node.siblings));
  item.style.setProperty('--level', String(node.level));
  if (node.hasChildren) item.setAttribute('aria-expanded', 'true');

  const row = el('div', { className: 'row', draggable: true });
  row.classList.toggle('selected', selected);
  const label = el('span', {
    className: 'label',
    textContent: node.page.title || 'Untitled',
  });
  prependIcon(label, node.page.icon);
  row.append(label, ...badges(shell, node));
  row.append(
    rowButton('plus', 'Add a page inside', () => on.add(id)),
    rowButton('trash', 'Move to trash', () => on.remove(id)),
  );
  row.addEventListener('click', (event) => {
    if ((event.target as HTMLElement).closest('button')) return;
    on.open(id);
  });
  item.addEventListener('focus', () => on.focus(id));
  item.addEventListener('keydown', (event) => {
    if (event.target !== item) return;
    on.key(event, id);
  });
  on.drag(row, id);
  item.append(row);
  return item;
}

/** A database's row count, Template, and the project of a top-level page. */
function badges(shell: Shell, node: TreeRow): HTMLElement[] {
  const found: HTMLElement[] = [];
  if (node.page.isDatabase) {
    const badge = el('span', {
      className: 'badge',
      textContent: node.rows.toLocaleString(),
      title: rowCount(node.rows),
    });
    badge.append(
      el('span', {
        className: 'visually-hidden',
        textContent: node.rows === 1 ? ' row' : ' rows',
      }),
    );
    found.push(badge);
  }
  if (node.page.isTemplate) {
    found.push(el('span', { className: 'badge', textContent: 'Template' }));
  }
  // With every project shown, a top-level page says which one it is in.
  const project =
    shell.selectedProject === undefined && node.page.parentId === null
      ? shell.projects.find((p) => p.id === node.page.projectId)
      : undefined;
  if (project) {
    found.push(
      el('span', {
        className: 'badge project-badge',
        textContent: project.icon || project.name,
        title: project.name,
      }),
    );
  }
  return found;
}

function rowButton(name: IconName, label: string, onClick: () => void) {
  const element = iconButton(name, label);
  element.addEventListener('click', onClick);
  // Reached with the keyboard through the tree item's own keys instead.
  element.tabIndex = -1;
  return element;
}
