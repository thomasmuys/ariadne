import {
  MAX_FILTER_ITEMS,
  TITLE_FIELD,
  type DatabaseFilter,
  type FilterCondition,
  type FilterGroup,
  type FilterJoin,
  type FilterValue,
  type Property,
} from '@ariadne/contracts';
import { fieldOf, operatorsFor, type Field } from '@ariadne/database';
import { button, el } from '../../dom.ts';
import { iconButton } from '../../icons.ts';
import type { PickerChoice } from '../../picker/choices.ts';
import { createPicker } from '../../picker/picker.ts';
import {
  withCondition,
  withJoin,
  withNewInGroup,
  withNewItem,
  type Place,
} from './filter-edits.ts';
import { valueControls } from './filter-values.ts';
import { conditionOn, OPERATOR_WORDS, withOperator } from './filter-words.ts';

/*
 * The Filter menu of a database view (#997): conditions on any property,
 * joined with And or Or, and groups of conditions joined their own way,
 * two levels deep as the engine takes them. Every change applies at once;
 * words typed apply after a short pause. It draws again only after its own
 * changes to the shape (a condition added or a property picked), keeping
 * the keyboard on the control it was on.
 */

export interface FilterPanelOptions {
  properties(): readonly Property[];
  filter(): DatabaseFilter;
  change(filter: DatabaseFilter): void;
}

const keyOf = ({ item, condition }: Place) =>
  condition === undefined ? `${item}` : `${item}-${condition}`;

const JOINS: PickerChoice[] = [
  { value: 'and', text: 'And' },
  { value: 'or', text: 'Or' },
];

const joinOf = (value: string): FilterJoin => (value === 'or' ? 'or' : 'and');

const quietButton = (text: string, run: () => void, key: string) => {
  const made = button(text, run, { className: 'quiet small' });
  made.dataset.focusKey = key;
  return made;
};

export class FilterPanel {
  readonly element = el('div', { className: 'db-filter' });
  #options: FilterPanelOptions;
  #body = el('div', { className: 'db-filter-items' });
  #empty = el('p', {
    className: 'db-filter-empty',
    textContent: 'No filters. Every row shows.',
  });
  #add: HTMLButtonElement;
  #addGroup: HTMLButtonElement;
  /** The filter as this menu last sent it, so typing builds on its own. */
  #latest: DatabaseFilter | undefined;

  constructor(options: FilterPanelOptions) {
    this.#options = options;
    this.#add = quietButton('Add filter', () => this.#addItem(false), 'add');
    this.#addGroup = quietButton(
      'Add filter group',
      () => this.#addItem(true),
      'add-group',
    );
    this.element.append(
      this.#empty,
      this.#body,
      el('div', { className: 'db-filter-actions' }, this.#add, this.#addGroup),
    );
  }

  /** Draws the filter as the view has it; keeps the keyboard where it was. */
  draw(): void {
    this.#latest = undefined;
    this.#draw();
  }

  get #filter(): DatabaseFilter {
    return this.#latest ?? this.#options.filter();
  }

  #send(next: DatabaseFilter, redraw: boolean): void {
    this.#latest = next;
    this.#options.change(next);
    if (redraw) this.#draw();
  }

  #addItem(group: boolean): void {
    const filter = this.#filter;
    const next = withNewItem(filter, this.#options.properties(), group);
    if (next === filter) return;
    this.#send(next, true);
    this.#focus(`${keyOf({ item: filter.items.length })}-field`);
  }

  #addToGroup(at: number): void {
    const filter = this.#filter;
    const next = withNewInGroup(filter, this.#options.properties(), at);
    if (next === filter) return;
    const group = next.items[at];
    const last =
      group && 'conditions' in group ? group.conditions.length - 1 : 0;
    this.#send(next, true);
    this.#focus(`${keyOf({ item: at, condition: last })}-field`);
  }

  /** And, Or or Where before item `at` of a list joined by `join`. */
  #joinWord(at: number, join: FilterJoin, group?: number): HTMLElement {
    if (at !== 1) {
      return el('span', {
        className: 'db-filter-join',
        textContent: at === 0 ? 'Where' : join === 'and' ? 'And' : 'Or',
      });
    }
    const picker = createPicker({
      className: 'field small db-filter-join',
      label: group === undefined ? 'Join filters' : 'Join the group',
      value: join,
      choices: JOINS,
    });
    picker.dataset.focusKey = `${group ?? 'top'}-join`;
    picker.addEventListener('change', () =>
      this.#send(withJoin(this.#filter, joinOf(picker.value), group), true),
    );
    return picker;
  }

  #setCondition(place: Place, next: FilterCondition, focus: string): void {
    this.#send(withCondition(this.#filter, place, next), true);
    this.#focus(`${keyOf(place)}-${focus}`);
  }

  #removeButton(place: Place): HTMLButtonElement {
    const remove = iconButton('close', 'Remove filter');
    remove.classList.add('quiet');
    const key = `${keyOf(place)}-remove`;
    remove.dataset.focusKey = key;
    remove.addEventListener('click', () => {
      this.#send(withCondition(this.#filter, place, undefined), true);
      // The keyboard goes to the next condition's remove, or Add filter.
      const removes = [
        ...this.#body.querySelectorAll<HTMLElement>(
          '[data-focus-key$="remove"]',
        ),
      ];
      const next =
        removes.find((r) => r.dataset.focusKey === key) ?? removes.at(-1);
      (next ?? this.#add).focus();
    });
    return remove;
  }

  #fieldPicker(field: Field, condition: FilterCondition, place: Place) {
    const properties = this.#options.properties();
    const picker = createPicker({
      className: 'field small',
      label: 'Property',
      value: field.id,
      choices: [
        { value: TITLE_FIELD, text: 'Title' },
        ...properties.map((p) => ({ value: p.id, text: p.name })),
      ],
    });
    picker.dataset.focusKey = `${keyOf(place)}-field`;
    picker.addEventListener('change', () => {
      const next = fieldOf(this.#options.properties(), picker.value);
      if (!next) return;
      this.#setCondition(place, conditionOn(next, condition.operator), 'field');
    });
    return picker;
  }

  #operatorPicker(field: Field, condition: FilterCondition, place: Place) {
    const operators = operatorsFor(field.type);
    const picker = createPicker({
      className: 'field small',
      label: 'Condition',
      value: condition.operator,
      choices: operators.map((value) => ({
        value,
        text: OPERATOR_WORDS[value],
      })),
    });
    picker.dataset.focusKey = `${keyOf(place)}-operator`;
    picker.addEventListener('change', () => {
      const operator = operators.find((o) => o === picker.value);
      if (!operator) return;
      const next = withOperator(field, condition, operator);
      this.#setCondition(place, next, 'operator');
    });
    return picker;
  }

  #conditionRow(
    condition: FilterCondition,
    place: Place,
    lead: HTMLElement,
  ): HTMLElement {
    const field = fieldOf(this.#options.properties(), condition.property);
    const row = el('div', { className: 'db-filter-row' });
    row.setAttribute('role', 'group');
    const remove = this.#removeButton(place);
    if (!field) {
      const gone = el('span', {
        className: 'db-filter-gone',
        textContent: 'A deleted property (no longer applies)',
      });
      row.append(lead, gone, remove);
      return row;
    }
    row.setAttribute('aria-label', `Filter on ${field.name}`);
    const set = (value: FilterValue | undefined, redraw: boolean) => {
      const { property, operator } = condition;
      const next =
        value === undefined ? { property, operator } : { ...condition, value };
      this.#send(withCondition(this.#filter, place, next), redraw);
    };
    row.append(
      lead,
      this.#fieldPicker(field, condition, place),
      this.#operatorPicker(field, condition, place),
      ...valueControls({
        field,
        condition,
        key: keyOf(place),
        set,
        focus: (key) => this.#focus(key),
      }),
      remove,
    );
    return row;
  }

  #groupRow(group: FilterGroup, at: number, lead: HTMLElement): HTMLElement {
    const box = el('div', { className: 'db-filter-group' });
    box.setAttribute('role', 'group');
    box.setAttribute('aria-label', 'Filter group');
    const rows = group.conditions.map((condition, i) =>
      this.#conditionRow(
        condition,
        { item: at, condition: i },
        this.#joinWord(i, group.join, at),
      ),
    );
    const more = quietButton(
      'Add filter to group',
      () => this.#addToGroup(at),
      `${at}-add`,
    );
    box.append(...rows, more);
    return el('div', { className: 'db-filter-row' }, lead, box);
  }

  #focus(key: string): void {
    this.element
      .querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(key)}"]`)
      ?.focus();
  }

  #drawAdds(full: boolean): void {
    for (const add of [this.#add, this.#addGroup]) {
      if (full) {
        add.setAttribute('aria-disabled', 'true');
        add.title = `A view takes ${MAX_FILTER_ITEMS} filters.`;
      } else {
        add.removeAttribute('aria-disabled');
        add.removeAttribute('title');
      }
    }
  }

  #draw(): void {
    const active = document.activeElement;
    const had =
      active instanceof HTMLElement && this.element.contains(active)
        ? active.dataset.focusKey
        : undefined;
    const filter = this.#filter;
    const rows = filter.items.map((item, at) => {
      const lead = this.#joinWord(at, filter.join);
      return 'conditions' in item
        ? this.#groupRow(item, at, lead)
        : this.#conditionRow(item, { item: at }, lead);
    });
    this.#body.replaceChildren(...rows);
    this.#empty.hidden = rows.length > 0;
    this.#drawAdds(filter.items.length >= MAX_FILTER_ITEMS);
    if (had && !this.element.contains(document.activeElement)) {
      this.#focus(had);
    }
  }
}
