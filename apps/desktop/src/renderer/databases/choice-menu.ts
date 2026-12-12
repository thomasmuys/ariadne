import type {
  Property,
  PropertyChoice,
  PropertyValue,
  StatusGroup,
} from '@ariadne/contracts';
import { el } from '../dom.ts';
import { icon } from '../icons.ts';
import { choicePill } from './property-display.ts';

/*
 * The menu that picks a select's, multi-select's or status's options (#933):
 * a field that finds an option by its words or makes a new one, over the
 * options as a list box. A select or status takes one option and closes; a
 * multi-select ticks options on and off and stays open.
 */

const GROUP_NAMES: Record<StatusGroup, string> = {
  todo: 'To do',
  doing: 'In progress',
  done: 'Complete',
};

export interface ChoiceMenuOptions {
  property: Property;
  value: PropertyValue | undefined;
  /** Stores a new value: an option's id, a multi-select's ids, or null. */
  pick(value: PropertyValue | null): void;
  /**
   * Adds an option by name and answers with it; left out where options are
   * fixed (a task's status, #1172).
   */
  create?: ((name: string) => Promise<PropertyChoice>) | undefined;
  /** A select or status picked: the menu is done. */
  done(): void;
}

export interface ChoiceMenu {
  readonly element: HTMLElement;
  focus(): void;
}

/** One line of the menu, top to bottom. */
export type MenuLine =
  | { kind: 'group'; name: string }
  | { kind: 'choice'; choice: PropertyChoice; picked: boolean }
  | { kind: 'create'; name: string }
  | { kind: 'clear' }
  | { kind: 'none' };

/** What a multi-select holds after `id` is ticked on or off. */
export function toggled(
  value: PropertyValue | undefined,
  id: string,
): string[] {
  const ids = Array.isArray(value) ? value : [];
  return ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id];
}

const fold = (name: string) => name.toLocaleLowerCase();

/**
 * The menu's lines for `typed`: the options whose names hold it (a status's
 * under their groups), Create for a new name, Clear for a set select or
 * status with nothing typed, or a line saying there are none.
 */
export function menuLines(
  type: Property['type'],
  choices: readonly PropertyChoice[],
  value: PropertyValue | undefined,
  typed: string,
): MenuLine[] {
  const name = typed.replace(/\s+/g, ' ').trim();
  const found = choices.filter((c) => fold(c.name).includes(fold(name)));
  const picked = (id: string) =>
    Array.isArray(value) ? value.includes(id) : value === id;
  const lines: MenuLine[] = [];
  const groups =
    type === 'status' ? (['todo', 'doing', 'done'] as const) : [undefined];
  for (const group of groups) {
    const inGroup = found.filter(
      (c) => group === undefined || (c.group ?? 'todo') === group,
    );
    if (group && inGroup.length > 0) {
      lines.push({ kind: 'group', name: GROUP_NAMES[group] });
    }
    for (const choice of inGroup) {
      lines.push({ kind: 'choice', choice, picked: picked(choice.id) });
    }
  }
  if (name && !choices.some((c) => fold(c.name) === fold(name))) {
    lines.push({ kind: 'create', name });
  }
  if (type !== 'multiSelect' && !name && value !== undefined) {
    lines.push({ kind: 'clear' });
  }
  if (!lines.some((line) => line.kind !== 'group'))
    lines.push({ kind: 'none' });
  return lines;
}

/** `lines` without Create, for options that are fixed. */
function fixedLines(lines: MenuLine[]): MenuLine[] {
  const kept = lines.filter((line) => line.kind !== 'create');
  return kept.some((line) => line.kind !== 'group')
    ? kept
    : [...kept, { kind: 'none' }];
}

/** The list item for `line`; lines that can't be picked are presentation. */
function lineElement(
  line: MenuLine,
  id: string,
  canCreate: boolean,
): HTMLLIElement {
  const item = el('li', { id });
  if (line.kind === 'group' || line.kind === 'none') {
    item.className = line.kind === 'group' ? 'menu-group' : 'choice-menu-none';
    item.textContent =
      line.kind === 'group'
        ? line.name
        : canCreate
          ? 'No options yet. Type a name to make one.'
          : 'No options match.';
    item.setAttribute('role', 'presentation');
    return item;
  }
  item.className = 'choice-menu-item';
  item.setAttribute('role', 'option');
  if (line.kind === 'choice') {
    item.setAttribute('aria-selected', String(line.picked));
    const check = icon('check');
    check.classList.add('choice-menu-check');
    const { name, color, group } = line.choice;
    item.append(check, choicePill(name, color, group));
  } else {
    item.textContent =
      line.kind === 'create' ? `Create “${line.name}”` : 'Clear';
  }
  // Keep the keyboard in the field when an option is clicked.
  item.addEventListener('pointerdown', (event) => event.preventDefault());
  return item;
}

let menus = 0;

function comboField(
  property: Property,
  listId: string,
  canCreate: boolean,
): HTMLInputElement {
  const words = canCreate ? 'Find or create an option' : 'Find an option';
  const field = el('input', {
    className: 'field small choice-menu-field',
    type: 'text',
    placeholder: words,
  });
  field.setAttribute('role', 'combobox');
  field.setAttribute('aria-label', `${property.name}: ${words.toLowerCase()}`);
  field.setAttribute('aria-autocomplete', 'list');
  field.setAttribute('aria-expanded', 'true');
  field.setAttribute('aria-controls', listId);
  return field;
}

export function createChoiceMenu(options: ChoiceMenuOptions): ChoiceMenu {
  const { property, pick, create, done } = options;
  let value = options.value;
  /** The options, with those made here added before the host says so. */
  let choices = property.options.choices ?? [];
  const many = property.type === 'multiSelect';
  const id = `choice-menu-${++menus}`;
  const canCreate = create !== undefined;
  const field = comboField(property, id, canCreate);
  const list = el('ul', { id, className: 'choice-menu-list' });
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', property.name);
  if (many) list.setAttribute('aria-multiselectable', 'true');
  let items: { element: HTMLElement; line: MenuLine }[] = [];
  let active = 0;
  let busy = false;

  function choose(choice: PropertyChoice): void {
    if (!many) {
      pick(value === choice.id ? null : choice.id);
      done();
      return;
    }
    value = toggled(value, choice.id);
    pick(value.length > 0 ? value : null);
    field.value = '';
    draw();
  }

  function make(name: string): void {
    if (busy || !create) return;
    busy = true;
    field.setAttribute('aria-busy', 'true');
    create(name)
      .then((choice) => {
        if (!choices.some((c) => c.id === choice.id)) {
          choices = [...choices, choice];
        }
        choose(choice);
      })
      .catch(() => {
        // The view says what went wrong; the typed words stay to try again.
      })
      .finally(() => {
        busy = false;
        field.removeAttribute('aria-busy');
      });
  }

  function run(line: MenuLine): void {
    if (line.kind === 'choice') choose(line.choice);
    else if (line.kind === 'create') make(line.name);
    else if (line.kind === 'clear') {
      pick(null);
      done();
    }
  }

  function draw(): void {
    const all = menuLines(property.type, choices, value, field.value);
    const lines = canCreate ? all : fixedLines(all);
    const elements = lines.map((line, index) => {
      const element = lineElement(line, `${id}-${index}`, canCreate);
      element.addEventListener('click', () => run(line));
      return { element, line };
    });
    list.replaceChildren(...elements.map((item) => item.element));
    items = elements.filter(
      ({ line }) => line.kind !== 'group' && line.kind !== 'none',
    );
    active = Math.min(active, Math.max(items.length - 1, 0));
    mark();
  }

  function mark(): void {
    items.forEach((item, index) => {
      item.element.dataset.active = String(index === active);
    });
    const current = items[active];
    if (current) {
      field.setAttribute('aria-activedescendant', current.element.id);
      current.element.scrollIntoView({ block: 'nearest' });
    } else field.removeAttribute('aria-activedescendant');
  }

  field.addEventListener('input', () => {
    active = 0;
    draw();
  });
  field.addEventListener('keydown', (event) => {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key] ?? 0;
    if (step !== 0 && items.length > 0) {
      event.preventDefault();
      active = (active + step + items.length) % items.length;
      mark();
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const line = items[active]?.line;
      if (line) run(line);
    }
  });
  draw();
  return {
    element: el('div', { className: 'choice-menu' }, field, list),
    focus: () => field.focus(),
  };
}
