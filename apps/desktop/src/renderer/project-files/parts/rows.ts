import { button, el } from '../../dom.ts';

/** A line in a file, as a search inside files found it. */
export interface FoundLine {
  path: string;
  /** Counted from 1. */
  line: number;
  text: string;
}

/** What a file's row offers, besides opening the file. */
export interface FileActions {
  open(path: string): void;
  showInFolder(path: string): void;
  /**
   * Opens the panel that links the file into a page, after `row`; the chip
   * points at `line` when given.
   */
  linkInPage(path: string, name: string, row: HTMLElement, line?: number): void;
  /** Opens a new agent run with the line in its prompt; left out, no button. */
  askAgent?(found: FoundLine): void;
}

/** A small hint line inside a list, such as "Loading…". */
export function hintItem(text: string): HTMLLIElement {
  return el('li', { className: 'hint file-hint', textContent: text });
}

/**
 * A file's row: its name opens it in its own app, and two quiet buttons
 * that show while the row is hovered or focused show it in its folder or
 * link it into a page. `detail` (its place in the folder) follows the name.
 */
export function fileRow(
  file: { path: string; name: string; detail?: string | undefined },
  actions: FileActions,
): HTMLLIElement {
  const open = button('', () => actions.open(file.path), {
    className: 'file-item',
    title: 'Open in its app',
  });
  open.dataset.focusKey = `file:${file.path}`;
  open.append(el('span', { className: 'file-name', textContent: file.name }));
  if (file.detail)
    open.append(
      el('span', { className: 'file-detail', textContent: file.detail }),
    );
  const show = button('Show in folder', () => actions.showInFolder(file.path), {
    className: 'quiet small',
  });
  show.dataset.focusKey = `show:${file.path}`;
  const row = el('div', { className: 'file-row' });
  const link = button(
    'Link in page…',
    () => actions.linkInPage(file.path, file.name, row),
    { className: 'quiet small' },
  );
  link.dataset.focusKey = `link:${file.path}`;
  link.setAttribute('aria-label', `Link ${file.name} in a page`);
  show.setAttribute('aria-label', `Show ${file.name} in its folder`);
  row.append(open, el('span', { className: 'file-actions' }, show, link));
  return el('li', { className: 'file-node' }, row);
}

/**
 * Puts `items` into `list` in order, moving only what moved: a row that
 * stays keeps its focus and its open folders. New rows go in before old
 * ones go out, so the scroll position holds.
 */
export function placeItems(list: HTMLElement, items: readonly Element[]): void {
  let next: Element | null = null;
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index]!;
    if (item.parentElement !== list) list.insertBefore(item, next);
    next = item;
  }
  const wanted = new Set(items);
  for (const child of [...list.children])
    if (!wanted.has(child)) child.remove();
  // Rows that kept their place are already in order; only others move.
  items.forEach((item, index) => {
    const at = list.children[index];
    if (at !== item) list.insertBefore(item, at ?? null);
  });
}
