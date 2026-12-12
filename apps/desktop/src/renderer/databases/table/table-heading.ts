import { el } from '../../dom.ts';
import { icon } from '../../icons.ts';
import { isTitle, type Column } from './table-cells.ts';

/* The table's column headings: Title, then each property's name. */

const HEADING_HINT =
  'Sort, rename, change the type, hide, move or delete (Shift+F10 in the column). Drag to move it.';

/** What tells columns apart: a redraw of the head when this changes. */
export const columnsKey = (columns: readonly Column[]) =>
  columns
    .map((c) =>
      isTitle(c)
        ? c.id
        : [c.id, c.name, c.type, JSON.stringify(c.options)].join('\n'),
    )
    .join('\n\n');

/** The handle on a heading's right edge that drags its width. */
function resizeHandle(): HTMLElement {
  const handle = el('span', { className: 'db-resize' });
  handle.title = 'Drag to resize; double-click for the usual width';
  handle.setAttribute('aria-hidden', 'true');
  return handle;
}

/** An arrow after a sorted column's name: up when ascending. */
function sortArrow(way: 'ascending' | 'descending' | undefined) {
  if (!way) return [];
  const arrow = icon(way === 'ascending' ? 'chevronUp' : 'chevronDown');
  arrow.classList.add('db-heading-sort');
  return [arrow];
}

/** A column's heading: Title, or a property's name that opens its menu. */
export function heading(
  column: Column,
  menu: (id: string) => void,
  way: 'ascending' | 'descending' | undefined,
) {
  const th = el('th', { scope: 'col' });
  th.dataset.column = column.id;
  th.setAttribute('aria-sort', way ?? 'none');
  if (isTitle(column)) {
    th.append(
      el(
        'span',
        { className: 'db-heading-title' },
        el('span', { className: 'db-heading-text', textContent: 'Title' }),
        ...sortArrow(way),
      ),
      resizeHandle(),
    );
    return th;
  }
  const name = el(
    'button',
    { type: 'button', className: 'db-heading', title: HEADING_HINT },
    el('span', { className: 'db-heading-text', textContent: column.name }),
    ...sortArrow(way),
  );
  name.tabIndex = -1;
  name.dataset.column = column.id;
  name.setAttribute('aria-haspopup', 'dialog');
  name.setAttribute('aria-expanded', 'false');
  name.addEventListener('click', () => menu(column.id));
  name.draggable = true;
  th.append(name, resizeHandle());
  return th;
}
