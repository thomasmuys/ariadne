import type { Page } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { prependIcon } from '../page-icons/icon-label.ts';
import {
  createVirtualList,
  markPosition,
} from '../virtual-list/virtual-list.ts';

export interface RowListOptions {
  /** The section under the page's title that holds the list. */
  root: HTMLElement;
  openRow(id: string): void;
  newRow(): void;
  /** Takes the keyboard when the list goes while it has it. */
  onLeave(): void;
}

export interface RowList {
  /** Shows `database`'s rows from `pages`, or hides the list for a page. */
  show(database: Page | undefined, pages: readonly Page[]): void;
  /** Puts the keyboard on the row of `id`, or the first row. */
  focus(id?: string): void;
  setConnected(connected: boolean): void;
}

/** A database's rows in their order: its subpages, by position. */
export function rowsOf(database: Page, pages: readonly Page[]): Page[] {
  return pages
    .filter((page) => page.parentId === database.id)
    .sort((a, b) => a.position - b.position);
}

/** "3 rows", "1 row". */
export const rowCount = (count: number): string =>
  `${count.toLocaleString()} ${count === 1 ? 'row' : 'rows'}`;

const MOVES: Record<string, (at: number, last: number) => number> = {
  ArrowDown: (at, last) => Math.min(at + 1, last),
  ArrowUp: (at) => Math.max(at - 1, 0),
  Home: () => 0,
  End: (_at, last) => last,
};

/**
 * A database page's rows under its title, until the table view (#908): one
 * line per row that opens it, and New row. The list keeps one tab stop and
 * moves with the arrows, Home and End; long databases draw only the rows in
 * view.
 */
export function createRowList({
  root,
  openRow,
  newRow,
  onLeave,
}: RowListOptions): RowList {
  const heading = el('h2', {
    id: 'database-rows-heading',
    className: 'database-rows-title',
    textContent: 'Rows',
  });
  const count = el('span', { className: 'database-rows-count' });
  const add = button('New row', newRow, {
    className: 'quiet small',
    title: 'Add a page to this database',
  });
  const list = el('ul', { className: 'database-row-list' });
  list.setAttribute('aria-labelledby', heading.id);
  const empty = el('p', {
    className: 'database-rows-empty',
    textContent:
      'No rows yet. Choose New row, or drag pages onto it in the sidebar.',
  });
  root.setAttribute('aria-labelledby', heading.id);
  root.append(
    el('div', { className: 'database-rows-head' }, heading, count, add),
    list,
    empty,
  );

  let rows: Page[] = [];
  /** The database shown, and how its rows looked when drawn. */
  let shownFor: string | undefined;
  let drawn = '';
  /** The row that takes the list's one tab stop. */
  let roving: string | undefined;

  const view = createVirtualList<Page>({
    container: list,
    key: (row) => row.id,
    render: renderRow,
    spacer: () => el('li', { className: 'database-row-spacer' }),
    keep: () => [roving],
    // A one-line `.database-row` in databases.css, as drawn.
    rowHeight: 31,
  });

  function renderRow(row: Page, index: number): HTMLElement {
    const open = button(row.title || 'Untitled', () => openRow(row.id), {
      className: 'database-row',
      tabIndex: row.id === roving ? 0 : -1,
    });
    prependIcon(open, row.icon);
    open.addEventListener('focus', () => setRoving(row.id));
    open.addEventListener('keydown', (event) => onKey(event, row.id));
    const item = markPosition(el('li', {}, open), index, rows.length);
    item.dataset.id = row.id;
    return item;
  }

  const rowButton = (id: string) =>
    view.row(id)?.querySelector<HTMLButtonElement>('button');

  function setRoving(id: string): void {
    if (roving === id) return;
    const before = roving === undefined ? undefined : rowButton(roving);
    if (before) before.tabIndex = -1;
    roving = id;
    const now = rowButton(id);
    if (now) now.tabIndex = 0;
  }

  function onKey(event: KeyboardEvent, id: string): void {
    const move = MOVES[event.key];
    if (!move || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    const at = rows.findIndex((row) => row.id === id);
    const next = rows[move(at, rows.length - 1)];
    if (next) focus(next.id);
  }

  function focus(id?: string): void {
    const target = id ?? rows[0]?.id;
    if (target === undefined) {
      add.focus();
      return;
    }
    setRoving(target);
    view.reveal(target)?.querySelector('button')?.focus();
  }

  return {
    show(database, pages) {
      if (!database) {
        // Turned back into a page (here, by Undo or elsewhere): the keyboard
        // goes to the title rather than the window.
        if (root.contains(document.activeElement)) onLeave();
        root.hidden = true;
        shownFor = undefined;
        drawn = '';
        rows = [];
        view.setItems([]);
        return;
      }
      root.hidden = false;
      const next = rowsOf(database, pages);
      const look = next.map((row) => `${row.id}\n${row.icon}\n${row.title}`);
      // Every page event and rename lands here: redraw only when the rows
      // look different, so a press on a row is never lost under it.
      if (database.id === shownFor && look.join('\n') === drawn) return;
      if (database.id !== shownFor) roving = undefined;
      const hadFocus = list.contains(document.activeElement);
      const at = rows.findIndex((row) => row.id === roving);
      rows = next;
      shownFor = database.id;
      drawn = look.join('\n');
      if (!rows.some((row) => row.id === roving)) {
        // The row went: the one that took its place takes the tab stop.
        roving = (at < 0 ? rows[0] : (rows[at] ?? rows.at(-1)))?.id;
      }
      count.textContent = rowCount(rows.length);
      empty.hidden = rows.length > 0;
      list.hidden = rows.length === 0;
      view.setItems(rows);
      if (hadFocus && !list.contains(document.activeElement)) focus(roving);
    },
    focus,
    setConnected(connected) {
      add.disabled = !connected;
    },
  };
}
