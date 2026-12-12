import {
  CARD_SIZES,
  DATABASE_LAYOUT_NAMES,
  DATABASE_LAYOUTS,
  DATE_GROUPINGS,
  layoutDates,
  layoutGroups,
  TITLE_FIELD,
  type DatabaseLayout,
  type DatabaseViewSettings,
  type Property,
} from '@ariadne/contracts';
import {
  canDateBy,
  canGroupBy,
  defaultDateBy,
  defaultGroupBy,
} from '@ariadne/database';
import { button, el } from '../../dom.ts';
import { createPicker } from '../../picker/picker.ts';
import { orderedProperties, withHidden } from './view-columns.ts';

/*
 * The Display menu of a database view (#997), as in Linear: the layout,
 * grouping and cards (#909), the ordering, whether long text wraps, and
 * which properties show. Each change applies to the view at once.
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

/** A picker of `choices` keyed `key`, with `label` for its name. */
function picker(
  label: string,
  key: string,
  value: string,
  choices: { value: string; text: string }[],
): HTMLButtonElement {
  return keyed(
    createPicker({ className: 'field small', label, value, choices }),
    key,
  );
}

const DATE_NAMES = { day: 'Day', week: 'Week', month: 'Month', year: 'Year' };
const SIZE_NAMES = { small: 'Small', medium: 'Medium', large: 'Large' };

/**
 * Shows `layout`; a board starts grouped, so it has columns, and a
 * calendar or timeline by a date, so it has days.
 */
const laidOut =
  (layout: DatabaseLayout, properties: readonly Property[]): Change =>
  (s) => ({
    ...s,
    layout,
    groupBy:
      layout === 'board' && s.groupBy === null
        ? defaultGroupBy(properties)
        : s.groupBy,
    dateBy:
      layoutDates(layout) && s.dateBy === null
        ? defaultDateBy(properties)
        : s.dateBy,
  });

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
      line('Layout', this.#layout(settings)),
      ...this.#dates(settings),
      ...this.#grouping(settings),
      ...this.#cards(settings),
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

  /** A picker that applies `change` with the value picked. */
  #picker(
    made: HTMLButtonElement,
    change: (value: string) => Change,
  ): HTMLButtonElement {
    const key = made.dataset.focusKey ?? '';
    made.addEventListener('change', () => this.#apply(change(made.value), key));
    return made;
  }

  #layout(settings: DatabaseViewSettings): HTMLElement {
    const choices = DATABASE_LAYOUTS.map((value) => ({
      value,
      text: DATABASE_LAYOUT_NAMES[value],
    }));
    const properties = this.#options.properties();
    return this.#picker(
      picker('Layout', 'layout', settings.layout, choices),
      (value) =>
        laidOut(
          DATABASE_LAYOUTS.find((l) => l === value) ?? 'table',
          properties,
        ),
    );
  }

  /** The date a calendar or timeline places rows by. */
  #dates(settings: DatabaseViewSettings): HTMLElement[] {
    if (!layoutDates(settings.layout)) return [];
    const dated = this.#options.properties().filter((p) => canDateBy(p.type));
    if (dated.length === 0) return [];
    const by =
      dated.find((p) => p.id === settings.dateBy) ??
      dated.find((p) => p.id === defaultDateBy(dated));
    const name = `${DATABASE_LAYOUT_NAMES[settings.layout]} by`;
    const choices = dated.map((p) => ({ value: p.id, text: p.name }));
    return [
      line(
        name,
        this.#picker(
          picker(name, 'date-by', by?.id ?? '', choices),
          (value) => (s) => ({ ...s, dateBy: value || null }),
        ),
      ),
    ];
  }

  /** Grouping and sub-grouping, how dates group, and empty groups. */
  #grouping(settings: DatabaseViewSettings): HTMLElement[] {
    if (!layoutGroups(settings.layout)) return [];
    const groupable = this.#options
      .properties()
      .filter((p) => canGroupBy(p.type));
    const choices = (none: string) => [
      { value: '', text: none },
      ...groupable.map((p) => ({ value: p.id, text: p.name })),
    ];
    const by = groupable.find((p) => p.id === settings.groupBy);
    const lines: HTMLElement[] = [
      line(
        'Grouping',
        this.#picker(
          picker('Grouping', 'group', by?.id ?? '', choices('No grouping')),
          (value) => (s) => ({ ...s, groupBy: value || null }),
        ),
      ),
    ];
    if (by && settings.layout === 'board') {
      const sub = groupable.find((p) => p.id === settings.subGroupBy);
      const others = choices('No sub-grouping').filter(
        (c) => c.value !== by.id,
      );
      lines.push(
        line(
          'Sub-grouping',
          this.#picker(
            picker('Sub-grouping', 'sub', sub?.id ?? '', others),
            (value) => (s) => ({ ...s, subGroupBy: value || null }),
          ),
        ),
      );
    }
    const dates = [by, groupable.find((p) => p.id === settings.subGroupBy)];
    if (dates.some((p) => p?.type === 'date' || p?.type.endsWith('Time'))) {
      const days = DATE_GROUPINGS.map((value) => ({
        value,
        text: DATE_NAMES[value],
      }));
      lines.push(
        line(
          'Dates by',
          this.#picker(
            picker('Group dates by', 'dates', settings.dateGrouping, days),
            (value) => (s) => ({
              ...s,
              dateGrouping:
                DATE_GROUPINGS.find((d) => d === value) ?? s.dateGrouping,
            }),
          ),
        ),
      );
    }
    if (by) {
      lines.push(
        this.#check(
          'Hide empty groups',
          settings.hideEmptyGroups,
          'hide-empty',
          (on) => (s) => ({ ...s, hideEmptyGroups: on }),
        ),
      );
    }
    return lines;
  }

  /** A board's or gallery's card size, and a gallery's covers. */
  #cards(settings: DatabaseViewSettings): HTMLElement[] {
    const { layout } = settings;
    if (layout !== 'board' && layout !== 'gallery') return [];
    const sizes = CARD_SIZES.map((value) => ({
      value,
      text: SIZE_NAMES[value],
    }));
    const lines: HTMLElement[] = [
      line(
        'Card size',
        this.#picker(
          picker('Card size', 'size', settings.cardSize, sizes),
          (value) => (s) => ({
            ...s,
            cardSize: CARD_SIZES.find((c) => c === value) ?? s.cardSize,
          }),
        ),
      ),
    ];
    if (layout === 'gallery') {
      const covers = [
        { value: 'image', text: 'First image' },
        { value: 'none', text: 'None' },
      ];
      lines.push(
        line(
          'Card cover',
          this.#picker(
            picker('Card cover', 'cover', settings.cover, covers),
            (value) => (s) => ({
              ...s,
              cover: value === 'none' ? 'none' : 'image',
            }),
          ),
        ),
      );
    }
    return lines;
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
