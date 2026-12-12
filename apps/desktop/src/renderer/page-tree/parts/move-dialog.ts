import type { Page } from '@ariadne/contracts';
import { outsideArchived, projectLabel } from '../../archived-projects.ts';
import { makeCombobox } from '../../combobox/combobox.ts';
import { button, el, uniqueId } from '../../dom.ts';
import { modalDialog, setOthersInert } from '../../modal.ts';
import type { Shell } from '../../shell.ts';
import {
  createVirtualList,
  markPosition,
} from '../../virtual-list/virtual-list.ts';
import type { MoveTarget } from '../tree.ts';

interface Destination {
  key: string;
  name: string;
  where: string;
  target: MoveTarget;
}

/** Exclude the whole branch in one pass, including rows hidden in the tree. */
function branch(pages: readonly Page[], source: Page) {
  const children = new Map<string, string[]>();
  for (const page of pages) {
    if (!page.parentId) continue;
    const list = children.get(page.parentId) ?? [];
    list.push(page.id);
    children.set(page.parentId, list);
  }
  const excluded = new Set([source.id]);
  for (const id of excluded) {
    for (const child of children.get(id) ?? []) excluded.add(child);
  }
  return excluded;
}

function controls(close: () => void) {
  const title = el('h2', {
    id: uniqueId('move-title'),
    className: 'dialog-title',
    textContent: 'Move page to…',
  });
  const input = el('input', {
    className: 'field',
    placeholder: 'Search pages and projects',
  });
  input.setAttribute('aria-label', input.placeholder);
  const list = el('ul', {
    id: uniqueId('destinations'),
    className: 'page-destinations',
  });
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', 'Pages and projects');
  makeCombobox(input, list.id, true);
  const empty = el('p');
  empty.setAttribute('role', 'status');
  const cancel = button('Cancel', close);
  const dialog = modalDialog(
    title.id,
    title,
    input,
    list,
    empty,
    el('div', { className: 'dialog-actions' }, cancel),
  );
  return { input, list, empty, cancel, dialog };
}

function destinations(shell: Shell, source: Page): Destination[] {
  const pages = outsideArchived(shell.pages, shell.archivedProjects);
  const excluded = branch(pages, source);
  const projects = new Map<string | null, string>([[null, 'No project']]);
  for (const project of shell.projects)
    projects.set(project.id, projectLabel(project));
  const result: Destination[] = [];
  const index = Number.MAX_SAFE_INTEGER;
  for (const [projectId, name] of projects) {
    if (!source.parentId && source.projectId === projectId) continue;
    result.push({
      key: projectId ?? 'none',
      name,
      where: 'Top level',
      target: { parentId: null, projectId, index },
    });
  }
  for (const page of pages) {
    if (excluded.has(page.id) || source.parentId === page.id) continue;
    const parent = page.parentId && shell.pagesById.get(page.parentId);
    const where = [
      projects.get(page.projectId),
      parent && (parent.title || 'Untitled'),
    ]
      .filter(Boolean)
      .join(' › ');
    result.push({
      key: page.id,
      name: [page.icon, page.title || 'Untitled'].filter(Boolean).join(' '),
      where,
      target: { parentId: page.id, index },
    });
  }
  return result;
}

function destinationRows(
  list: HTMLElement,
  selection: () => { active: number; size: number; key: string | undefined },
  pick: (option: Destination) => void,
) {
  return createVirtualList<Destination>({
    container: list,
    rowHeight: 44,
    key: (option) => option.key,
    keep: () => [selection().key],
    spacer: () => el('li'),
    render(option, index) {
      const row = markPosition(
        el(
          'li',
          { id: list.id + '-' + index },
          el('span', { textContent: option.name }),
          el('small', { textContent: option.where }),
        ),
        index,
        selection().size,
      );
      row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', String(index === selection().active));
      row.addEventListener('mousedown', (event) => event.preventDefault());
      row.addEventListener('click', () => pick(option));
      return row;
    },
  });
}

/** Search the window's page list, keeping the keyboard in the search box. */
export function moveDialog(
  shell: Shell,
  source: Page,
  move: (target: MoveTarget) => void,
  closed: () => void,
) {
  const opener = document.activeElement;

  const { input, list, empty, cancel, dialog } = controls(close);
  document.body.append(dialog);
  dialog.hidden = false;
  setOthersInert(dialog, true);
  let all = destinations(shell, source);
  let matches: Destination[] = [];
  let active = 0;
  const rows = destinationRows(
    list,
    () => ({ active, size: matches.length, key: matches[active]?.key }),
    pick,
  );
  function close() {
    rows.dispose();
    setOthersInert(dialog, false);
    dialog.remove();
    if (
      opener instanceof HTMLElement &&
      opener !== document.body &&
      opener.isConnected
    )
      opener.focus();
    closed();
  }
  function pick(option: Destination) {
    const page = shell.pagesById.get(source.id);
    if (
      page?.parentId !== source.parentId ||
      page.projectId !== source.projectId
    ) {
      close();
      shell.showNotice(
        'The page moved or was deleted. Check the sidebar and try again.',
      );
      return;
    }
    // A second window can move the destination while the user is choosing.
    all = destinations(shell, page);
    const latest = all.find((item) => item.key === option.key);
    if (latest?.where !== option.where || latest.name !== option.name) {
      filter();
      empty.hidden = false;
      empty.textContent =
        'That destination changed. Choose where to move the page again.';
      return;
    }
    close();
    move(latest.target);
  }
  function select(index: number) {
    const previous = matches[active];
    if (previous)
      rows.row(previous.key)?.setAttribute('aria-selected', 'false');
    active = index;
    const option = matches[index];
    if (!option) {
      input.removeAttribute('aria-activedescendant');
      return;
    }
    const row = rows.reveal(option.key);
    if (row) {
      row.setAttribute('aria-selected', 'true');
      input.setAttribute('aria-activedescendant', row.id);
    }
  }
  function filter() {
    const query = input.value.trim().toLowerCase();
    matches = all.filter((option) => option.name.toLowerCase().includes(query));
    empty.hidden = matches.length > 0;
    empty.textContent = all.length
      ? 'No matching page or project. Try another name.'
      : 'Create another page or project to move this page.';
    list.hidden = !matches.length;
    active = 0;
    rows.setItems(matches);
    select(0);
  }
  input.addEventListener('input', filter);
  dialog.addEventListener('click', (event) => {
    if (event.target === dialog) close();
  });
  dialog.addEventListener('keydown', (event) => {
    if (event.isComposing) return;
    const count = matches.length;
    if (event.key === 'Escape') close();
    else if (event.key === 'Tab')
      (event.target === input ? cancel : input).focus();
    else if (event.target !== input || !count) return;
    else if (event.key === 'ArrowDown') select((active + 1) % count);
    else if (event.key === 'ArrowUp') select((active + count - 1) % count);
    else if (event.key === 'Enter') pick(matches[active]!);
    else return;
    event.preventDefault();
    event.stopPropagation();
  });
  filter();
  input.focus();
  return close;
}
