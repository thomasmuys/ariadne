import type { NeedsYouItem, Project } from '@ariadne/contracts';
import { el, keepingFocus } from '../../dom.ts';
import { icon } from '../../icons.ts';
import type { ClickKeys } from '../../task-selection/task-selection.ts';
import { tileColor, tileText } from '../../rail/tile-look.ts';
import {
  createVirtualList,
  markPosition,
} from '../../virtual-list/virtual-list.ts';
import {
  GROUP_NAMES,
  itemLine,
  KIND_NAMES,
  rowWords,
  waitedFor,
  type NeedsYouRow,
} from '../state/rows.ts';

export interface ListPaneOptions {
  /** The project an item belongs to, archived ones too. */
  projectOf(id: string | null): Project | undefined;
  /** The user picked an item with the pointer or Enter. */
  choose(key: string): void;
  /**
   * A click that selects instead: Ctrl (Cmd) or the row's box toggles the
   * item, Shift adds a range.
   */
  pick(key: string, keys: ClickKeys): void;
}

export interface ListPane {
  /** The list itself, which the view adds beside its empty and loading states. */
  readonly element: HTMLElement;
  /**
   * Draws `rows`, with `selected` marked as the one in the pane and
   * `picked` as selected for the bar.
   */
  show(
    rows: readonly NeedsYouRow[],
    selected: string | undefined,
    picked: ReadonlySet<string>,
    now: Date,
  ): void;
  /** Draws, scrolls to and focuses an item's row; false when not listed. */
  focusRow(key: string): boolean;
  /** Whether the keyboard is on one of its rows. */
  hasFocus(): boolean;
  /** The item whose row has the keyboard, if one has. */
  focusedKey(): string | undefined;
}

/** A small tile in the project's colour with its first letter, or none. */
function projectTile(project: Project | undefined): HTMLElement {
  const tile = el('span', { className: 'needs-you-tile' });
  tile.setAttribute('aria-hidden', 'true');
  if (project) {
    tile.dataset.color = tileColor(project);
    tile.textContent = tileText(project);
  } else tile.classList.add('none');
  return tile;
}

/** What an item's row needs besides the item. */
interface RowContext {
  project: Project | undefined;
  selected: string | undefined;
  /** Whether it is among the items selected for the bar. */
  picked: boolean;
  /** Its place among the items, and how many there are. */
  place: number;
  size: number;
  now: Date;
  choose(key: string): void;
  pick(key: string, keys: ClickKeys): void;
}

/** The box that selects a row, ticked while it is selected. */
function pickBox(picked: boolean): HTMLElement {
  const box = el('span', { className: 'needs-you-pick' });
  box.setAttribute('aria-hidden', 'true');
  if (picked) box.append(icon('check'));
  return box;
}

/** A row's clicks: a plain one chooses it, a modified one or its box selects. */
function onRowClick(
  row: HTMLElement,
  key: string,
  { choose, pick }: Pick<RowContext, 'choose' | 'pick'>,
): void {
  const modified = (event: MouseEvent) =>
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey ||
    (event.target instanceof Element &&
      event.target.closest('.needs-you-pick') !== null);
  // No text selection or focus move from a click that selects.
  row.addEventListener('mousedown', (event) => {
    if (modified(event)) event.preventDefault();
  });
  row.addEventListener('click', (event) => {
    if (!modified(event)) {
      choose(key);
      return;
    }
    const command = event.ctrlKey || event.metaKey;
    pick(key, {
      toggle: !event.shiftKey || command,
      range: event.shiftKey && !command,
    });
  });
}

/** An item's row: box, unread dot, tile, title, age, kind and one line. */
function itemRow(item: NeedsYouItem, context: RowContext): HTMLElement {
  const { project, selected, picked, place, size, now } = context;
  const row = el(
    'button',
    {
      type: 'button',
      className: 'needs-you-row',
      // One tab stop: the chosen row, or the first with none chosen.
      tabIndex:
        item.key === selected || (selected === undefined && place === 0)
          ? 0
          : -1,
    },
    el(
      'span',
      { className: 'needs-you-row-top' },
      pickBox(picked),
      el('span', { className: 'needs-you-dot' }),
      projectTile(project),
      el('span', {
        className: 'needs-you-row-title',
        textContent: item.title,
      }),
      el('span', {
        className: 'needs-you-row-age',
        textContent: waitedFor(item.waitingSince, now),
      }),
    ),
    el(
      'span',
      { className: 'needs-you-row-line' },
      el('span', {
        className: `needs-you-chip kind-${item.kind}`,
        textContent: KIND_NAMES[item.kind],
      }),
      el('span', {
        className: 'needs-you-row-text',
        textContent: itemLine(item),
      }),
    ),
  );
  row.dataset.key = item.key;
  row.dataset.focusKey = item.key;
  row.dataset.read = String(item.read);
  row.dataset.picked = String(picked);
  row.setAttribute('aria-current', String(item.key === selected));
  row.setAttribute('aria-label', rowWords(item, project?.name, now));
  if (picked) row.setAttribute('aria-description', 'Selected');
  onRowClick(row, item.key, context);
  return markPosition(row, place, size);
}

/**
 * The list of what waits, edge to edge on hairlines: each group under its
 * band, each item with an unread dot, its project's tile, its title, how
 * long it has waited, its kind and one line about it. Long lists draw only
 * the rows in view.
 */
export function createListPane({
  projectOf,
  choose,
  pick,
}: ListPaneOptions): ListPane {
  const element = el('ul', { className: 'needs-you-list' });
  element.setAttribute('aria-label', 'Waiting on you');
  let selected: string | undefined;
  let picked: ReadonlySet<string> = new Set();
  let now = new Date();
  let size = 0;
  /** Each item's place among the items, for screen readers. */
  let places = new Map<string, number>();

  function render(row: NeedsYouRow): HTMLElement {
    if (row.type === 'group')
      return el(
        'li',
        { className: 'needs-you-group' },
        el(
          'h3',
          { className: 'needs-you-group-name' },
          GROUP_NAMES[row.group],
          el('span', {
            className: 'needs-you-group-count',
            textContent: String(row.count),
          }),
        ),
      );
    return el(
      'li',
      {},
      itemRow(row.item, {
        project: projectOf(row.item.projectId),
        selected,
        picked: picked.has(row.key),
        place: places.get(row.key) ?? 0,
        size,
        now,
        choose,
        pick,
      }),
    );
  }

  const list = createVirtualList<NeedsYouRow>({
    container: element,
    key: (row) => row.key,
    render,
    spacer: () => el('li', { className: 'virtual-gap' }),
    rowHeight: 60,
    stamp: (row) =>
      row.type === 'group'
        ? `${row.group}:${row.count}`
        : [
            JSON.stringify(row.item),
            projectOf(row.item.projectId)?.name ?? '',
            row.item.projectId
              ? (projectOf(row.item.projectId)?.color ?? '')
              : '',
            waitedFor(row.item.waitingSince, now),
            row.key === selected,
            picked.has(row.key),
            places.get(row.key),
            size,
          ].join('\n'),
  });

  return {
    element,
    show(rows, chosen, picks, at) {
      selected = chosen;
      picked = picks;
      // Every row's box shows while any is selected.
      element.dataset.picking = String(picks.size > 0);
      now = at;
      places = new Map();
      for (const row of rows)
        if (row.type === 'item') places.set(row.key, places.size);
      size = places.size;
      // A row redrawn while focused (read now, a minute older) keeps focus.
      keepingFocus(element, () => list.update(rows));
    },
    focusRow(key) {
      const row = list.reveal(key);
      const button =
        row?.querySelector<HTMLButtonElement>('.needs-you-row') ??
        (row?.matches('.needs-you-row') ? (row as HTMLButtonElement) : null);
      if (!button) return false;
      button.focus();
      return true;
    },
    hasFocus() {
      return (
        document.activeElement instanceof HTMLElement &&
        document.activeElement.matches('.needs-you-row') &&
        element.contains(document.activeElement)
      );
    },
    focusedKey() {
      const focused = document.activeElement;
      return focused instanceof HTMLElement && element.contains(focused)
        ? focused.dataset.key
        : undefined;
    },
  };
}
