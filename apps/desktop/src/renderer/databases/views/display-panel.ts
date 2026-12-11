import {
  DATABASE_LAYOUT_NAMES,
  DATABASE_LAYOUTS,
  TITLE_FIELD,
  type DatabaseViewSettings,
  type Property,
} from '@ariadne/contracts';
import { button, el } from '../../dom.ts';
import { createPicker } from '../../picker/picker.ts';
import { orderedProperties, withHidden } from './view-columns.ts';

/*
 * The Display menu of a database view (#997), as in Linear: the layout,
 * grouping (with the board, #909), the ordering, whether long text wraps,
 * and which properties show. Each change applies to the view at once.
 */

export interface DisplayPanelOptions {
  properties(): readonly Property[];
  settings(): DatabaseViewSettings | undefined;
  change(next: DatabaseViewSettings): void;
}

type Change = (settings: DatabaseViewSettings) => DatabaseViewSettings;

/** The ordering picker's value for the database's own order. */
const MANUAL = 'manual';

const label = (text: string) =>
  el('span', { className: 'task-filter-name', textContent: text });

const line = (text: string, control: HTMLElement) =>
  el('div', { className: 'db-display-line' }, label(text), control);

const keyed = <E extends HTMLElement>(element: E, key: string): E => {
  element.dataset.focusKey = key;
  return element;
};

const direction = (value: string) =>
  value === 'descending' ? 'descending' : 'ascending';

function layoutPicker(settings: DatabaseViewSettings): HTMLElement {
  return keyed(
    createPicker({
      className: 'field small',
      label: 'Layout',
      value: settings.layout,
      choices: [
        ...DATABASE_LAYOUTS.map((value) => ({
          value,
          text: DATABASE_LAYOUT_NAMES[value],
        })),
        ...['Board', 'List', 'Gallery'].map((text) => ({
          value: text.toLowerCase(),
          text,
          disabled: true,
          title: 'Coming soon.',
        })),
      ],
    }),
    'layout',
  );
}

function groupingPicker(): HTMLElement {
  const picker = createPicker({
    className: 'field small',
    label: 'Grouping',
    value: 'none',
    choices: [{ value: 'none', text: 'No grouping' }],
  });
  picker.disabled = true;
  picker.title = 'Grouping comes with the board and list layouts.';
  return picker;
}

/** Sorts led by `property` (none for Manual), the others kept after it. */
const orderedBy =
  (property: string): Change =>
  (s) => ({
    ...s,
    sorts:
      property === MANUAL
        ? []
        : [
            { property, direction: s.sorts[0]?.direction ?? 'ascending' },
            ...s.sorts.slice(1).filter((x) => x.property !== property),
          ],
  });

const firstDirection =
  (way: string): Change =>
  (s) => ({
    ...s,
    sorts: s.sorts.map((sort, at) =>
      at === 0 ? { ...sort, direction: direction(way) } : sort,
    ),
  });

export class DisplayPanel {
  readonly element = el('div', { className: 'db-display' });
  #options: DisplayPanelOptions;

  constructor(options: DisplayPanelOptions) {
    this.#options = options;
  }

  draw(): void {
    const settings = this.#options.settings();
    if (!settings) {
      this.element.replaceChildren();
      return;
    }
    this.element.replaceChildren(
      line('Layout', layoutPicker(settings)),
      line('Grouping', groupingPicker()),
      line('Ordering', this.#ordering(settings)),
      this.#check('Wrap long text', settings.wrap, 'wrap', (on) => (s) => ({
        ...s,
        wrap: on,
      })),
      this.#properties(settings),
    );
  }

  #apply(change: Change, focus: string): void {
    const settings = this.#options.settings();
    if (!settings) return;
    this.#options.change(change(settings));
    this.draw();
    this.element
      .querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(focus)}"]`)
      ?.focus();
  }

  #check(
    text: string,
    on: boolean,
    key: string,
    change: (on: boolean) => Change,
  ): HTMLElement {
    const box = keyed(el('input', { type: 'checkbox', checked: on }), key);
    box.addEventListener('change', () => this.#apply(change(box.checked), key));
    return el('label', { className: 'db-display-check' }, box, text);
  }

  #ordering(settings: DatabaseViewSettings): HTMLElement {
    const first = settings.sorts[0];
    const properties = this.#options.properties();
    const known =
      first &&
      (first.property === TITLE_FIELD ||
        properties.some((p) => p.id === first.property));
    const by = keyed(
      createPicker({
        className: 'field small',
        label: 'Ordering',
        value: known ? first.property : MANUAL,
        choices: [
          { value: MANUAL, text: 'Manual' },
          { value: TITLE_FIELD, text: 'Title' },
          ...properties.map((p) => ({ value: p.id, text: p.name })),
        ],
      }),
      'ordering',
    );
    by.title = 'Manual keeps the database’s order. Sort sets more than one.';
    by.addEventListener('change', () =>
      this.#apply(orderedBy(by.value), 'ordering'),
    );
    const way = keyed(
      createPicker({
        className: 'field small',
        label: 'Ordering direction',
        value: first?.direction ?? 'ascending',
        choices: [
          { value: 'ascending', text: 'Ascending' },
          { value: 'descending', text: 'Descending' },
        ],
      }),
      'direction',
    );
    way.disabled = !known;
    way.addEventListener('change', () =>
      this.#apply(firstDirection(way.value), 'direction'),
    );
    return el('div', { className: 'db-display-pair' }, by, way);
  }

  #properties(settings: DatabaseViewSettings): HTMLElement {
    const hidden = new Set(settings.hidden);
    const properties = orderedProperties(this.#options.properties(), settings);
    const boxes = properties.map((property) =>
      this.#check(
        property.name,
        !hidden.has(property.id),
        `show-${property.id}`,
        (on) => (s) => withHidden(s, property.id, !on),
      ),
    );
    const all = (show: boolean) => () =>
      this.#apply(
        (s) => ({ ...s, hidden: show ? [] : properties.map((p) => p.id) }),
        show ? 'show-all' : 'hide-all',
      );
    const quiet = { className: 'quiet small' };
    const showAll = keyed(button('Show all', all(true), quiet), 'show-all');
    const hideAll = keyed(button('Hide all', all(false), quiet), 'hide-all');
    const list = el('div', { className: 'db-display-properties' }, ...boxes);
    list.setAttribute('role', 'group');
    list.setAttribute('aria-label', 'Properties shown');
    const empty = el('p', {
      className: 'db-filter-empty',
      textContent: 'No properties yet.',
    });
    return el(
      'div',
      { className: 'db-display-section' },
      line(
        'Properties shown',
        el('span', { className: 'db-display-pair' }, showAll, hideAll),
      ),
      properties.length > 0 ? list : empty,
    );
  }
}
