import {
  MAX_SORTS,
  TITLE_FIELD,
  type DatabaseSort,
  type Property,
} from '@ariadne/contracts';
import { fieldOf } from '@ariadne/database';
import { button, el } from '../../dom.ts';
import { iconButton } from '../../icons.ts';
import { createPicker } from '../../picker/picker.ts';
import { movedSort } from './sorts.ts';

/*
 * The Sort menu of a database view (#997): several sorts, the first
 * deciding first, each on a property (or the title) one way or the other.
 * Move up and Move down (or Alt+Up and Alt+Down) change which decides
 * first. With none, rows keep the database's order.
 */

export interface SortPanelOptions {
  properties(): readonly Property[];
  sorts(): readonly DatabaseSort[];
  change(sorts: DatabaseSort[]): void;
}

const DIRECTIONS = [
  { value: 'ascending', text: 'Ascending' },
  { value: 'descending', text: 'Descending' },
];

export class SortPanel {
  readonly element = el('div', { className: 'db-sort' });
  #options: SortPanelOptions;
  #list = el('div', { className: 'db-filter-items' });
  #empty = el('p', {
    className: 'db-filter-empty',
    textContent: 'No sorts. Rows keep the database’s order.',
  });
  #add = button('Add sort', () => this.#addSort(), {
    className: 'quiet small',
  });

  constructor(options: SortPanelOptions) {
    this.#options = options;
    this.#add.dataset.focusKey = 'add';
    this.element.append(
      this.#empty,
      this.#list,
      el('div', { className: 'db-filter-actions' }, this.#add),
    );
  }

  draw(): void {
    const sorts = this.#options.sorts();
    this.#list.replaceChildren(
      ...sorts.map((sort, at) => this.#row(sort, at, sorts)),
    );
    this.#empty.hidden = sorts.length > 0;
    this.#add.disabled = sorts.length >= MAX_SORTS;
  }

  #send(sorts: DatabaseSort[], focus: string): void {
    this.#options.change(sorts);
    this.draw();
    this.element
      .querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(focus)}"]`)
      ?.focus();
  }

  #addSort(): void {
    const sorts = this.#options.sorts();
    if (sorts.length >= MAX_SORTS) return;
    // The first column not sorted on yet.
    const used = new Set(sorts.map((s) => s.property));
    const ids = [TITLE_FIELD, ...this.#options.properties().map((p) => p.id)];
    const property = ids.find((id) => !used.has(id)) ?? TITLE_FIELD;
    this.#send(
      [...sorts, { property, direction: 'ascending' }],
      `${sorts.length}-field`,
    );
  }

  #row(sort: DatabaseSort, at: number, all: readonly DatabaseSort[]) {
    const replace = (next: DatabaseSort | undefined) =>
      all.flatMap((s, i) => (i === at ? (next ? [next] : []) : [s]));
    const move = (step: -1 | 1) => {
      const to = at + step;
      if (to < 0 || to >= all.length) return;
      this.#send(movedSort(all, at, step), `${to}-field`);
    };
    const remove = iconButton('close', 'Remove sort');
    remove.classList.add('quiet');
    remove.addEventListener('click', () => {
      const next = replace(undefined);
      const focus =
        next.length === 0 ? 'add' : `${Math.min(at, next.length - 1)}-field`;
      this.#send(next, focus);
    });
    const line = el(
      'div',
      { className: 'db-filter-row' },
      el('span', {
        className: 'db-filter-join',
        textContent: at === 0 ? 'Sort by' : 'Then by',
      }),
      ...this.#pickers(sort, at, replace),
      ...moveButtons(at, all.length, move),
      remove,
    );
    line.setAttribute('role', 'group');
    line.setAttribute('aria-label', `Sort ${at + 1}`);
    line.addEventListener('keydown', (event) => {
      if (!event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      move(event.key === 'ArrowUp' ? -1 : 1);
    });
    return line;
  }

  /** The property and direction pickers of the sort at `at`. */
  #pickers(
    sort: DatabaseSort,
    at: number,
    replace: (next: DatabaseSort) => DatabaseSort[],
  ): HTMLElement[] {
    const properties = this.#options.properties();
    const which = createPicker({
      className: 'field small',
      label: 'Sort by',
      value: fieldOf(properties, sort.property) ? sort.property : '',
      placeholder: 'A deleted property',
      choices: [
        { value: TITLE_FIELD, text: 'Title' },
        ...properties.map((p) => ({ value: p.id, text: p.name })),
      ],
    });
    which.dataset.focusKey = `${at}-field`;
    which.addEventListener('change', () =>
      this.#send(replace({ ...sort, property: which.value }), `${at}-field`),
    );
    const way = createPicker({
      className: 'field small',
      label: 'Direction',
      value: sort.direction,
      choices: DIRECTIONS,
    });
    way.dataset.focusKey = `${at}-direction`;
    way.addEventListener('change', () => {
      const direction = way.value === 'descending' ? 'descending' : 'ascending';
      this.#send(replace({ ...sort, direction }), `${at}-direction`);
    });
    return [which, way];
  }
}

function moveButtons(
  at: number,
  count: number,
  move: (step: -1 | 1) => void,
): HTMLButtonElement[] {
  const up = iconButton('chevronUp', 'Move sort up', 'Alt+Up');
  up.classList.add('quiet');
  up.disabled = at === 0;
  up.addEventListener('click', () => move(-1));
  const down = iconButton('chevronDown', 'Move sort down', 'Alt+Down');
  down.classList.add('quiet');
  down.disabled = at === count - 1;
  down.addEventListener('click', () => move(1));
  return [up, down];
}
