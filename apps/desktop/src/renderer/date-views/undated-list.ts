import { el } from '../dom.ts';
import { createDatePicker } from '../date-picker/date-picker.ts';
import { prependIcon } from '../page-icons/icon-label.ts';
import {
  createVirtualList,
  markPosition,
} from '../virtual-list/virtual-list.ts';
import {
  undatedKey,
  type DatedItem,
  type DateLook,
  type DateViewHooks,
} from './dated-item.ts';
import type { ItemDrag } from './item-drag.ts';

/*
 * The items with no date, beside a calendar or timeline (#910): drag one
 * onto a day, or give it a day with its date field, the keyboard's way.
 * An item dropped on the list loses its date. A long list draws only the
 * items in view.
 */

export interface UndatedList {
  readonly element: HTMLElement;
  draw(items: readonly DatedItem[], look: DateLook): void;
  reveal(key: string): HTMLElement | undefined;
  dispose(): void;
}

export function createUndatedList(options: {
  /** Unique in the window: the heading's id. */
  id: string;
  /** What the list says when every item has a date. */
  allDated: string;
  hooks: DateViewHooks;
  drag: ItemDrag;
}): UndatedList {
  const { hooks, drag } = options;
  const heading = el('h3', { id: options.id });
  const items = el('ul');
  const empty = el('p', {
    className: 'calendar-empty',
    textContent: options.allDated,
  });
  const element = el(
    'section',
    { className: 'calendar-undated db-undated' },
    heading,
    items,
    empty,
  );
  element.setAttribute('aria-labelledby', heading.id);
  let look: DateLook | undefined;
  let size = 0;

  const list = createVirtualList<DatedItem>({
    container: items,
    key: (item) => item.id,
    render: (item, index) => markPosition(itemElement(item), index, size),
    spacer: () => el('li'),
    keep: () => [drag.dragged?.id],
    // A title with its date field below it, in database-dates.css.
    rowHeight: 62,
    stamp: (item) =>
      JSON.stringify([item.title, item.icon, look?.movable, look?.hint]),
  });

  drag.accept(element, (dragged) => {
    if (dragged.from !== null && look?.movable) hooks.clear(dragged.id);
  });

  function itemElement(item: DatedItem): HTMLLIElement {
    const open = el('button', {
      type: 'button',
      className: 'db-date-open',
      title: item.title,
    });
    open.dataset.focusKey = undatedKey(item.id);
    open.append(
      el('span', { className: 'db-date-title', textContent: item.title }),
    );
    prependIcon(open, item.icon);
    if (look) open.setAttribute('aria-describedby', look.hint);
    open.addEventListener('click', () => hooks.open(item.id));
    open.addEventListener('keydown', (event) => {
      if (event.ctrlKey || event.metaKey) return;
      if (hooks.key(item.id, event)) event.preventDefault();
    });
    const row = el('li', { className: 'db-date-item' }, open);
    row.dataset.id = item.id;
    if (look?.movable) {
      drag.draggable(open, { id: item.id, from: null });
      const field = createDatePicker({
        className: 'field small',
        label: `Date for ${item.title}`,
        placeholder: 'Add a date',
        clearable: false,
        today: () => look?.today ?? '',
      });
      field.addEventListener('change', () => {
        if (field.value) hooks.move(item.id, field.value, true);
      });
      row.append(field);
    }
    return row;
  }

  return {
    element,
    draw(next, nextLook) {
      look = nextLook;
      size = next.length;
      heading.textContent = `No date (${next.length})`;
      empty.hidden = next.length > 0;
      list.update(next);
    },
    reveal: (key) =>
      list
        .reveal(key.startsWith('nd|') ? key.slice(3) : key)
        ?.querySelector<HTMLElement>('.db-date-open') ?? undefined,
    dispose: () => list.dispose(),
  };
}
