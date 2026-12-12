import {
  canRetypeFrom,
  canRetypeTo,
  isLinkType,
  isSetByAriadne,
  PROPERTY_TYPE_NAMES,
  PROPERTY_TYPES,
  type Property,
  type PropertyType,
  type RollupInput,
} from '@ariadne/contracts';
import { armOnce } from '../armed-button.ts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { createPicker } from '../picker/picker.ts';
import {
  formatChoices,
  formatOf,
  NUMBER_FORMATS,
  propertyNameProblem,
  type NumberOptions,
} from './add-property.ts';
import { createFormulaField, type FormulaField } from './formula-field.ts';
import { relationWords } from './link-names.ts';
import { createRollupFields, type RollupFields } from './rollup-fields.ts';

/*
 * A property's menu (#934), from its name or Shift+F10 on its value: its
 * name to rename, its type and a number's format, then Duplicate, Move up,
 * Move down and Delete. Changing the type says first how many values the
 * new type can't keep; Delete asks for a second press. Each change offers
 * Undo in the notice bar once it is made.
 */

/** Where the keyboard starts when the menu opens. */
export type MenuFocus = 'name' | 'type' | 'delete';

export interface PropertyMenuOptions {
  property: Property;
  canMoveUp: boolean;
  canMoveDown: boolean;
  /** Moves read Move left and Move right, as in a table's header (#996). */
  sideways?: boolean;
  /**
   * Built into the rows (a task's status, #1172): its name and type stay,
   * and it can't be duplicated or deleted.
   */
  builtIn?: boolean | undefined;
  /**
   * Sorts the view by this property alone (a table's column), or takes its
   * sort off with null.
   */
  sort?: ((way: 'ascending' | 'descending' | null) => void) | undefined;
  /** How the view sorts by this property now, if it does. */
  sorted?: 'ascending' | 'descending' | undefined;
  /** Why a copy can't be made (the database is full), if it can't. */
  fullText?: string | undefined;
  rename(name: string): Promise<void>;
  /** How many values changing to `type` would lose. */
  previewRetype(type: PropertyType): Promise<number>;
  retype(type: PropertyType): Promise<void>;
  setFormat(options: NumberOptions): Promise<void>;
  /**
   * For a rollup (#1140): the database's properties, the properties of a
   * database a relation links, and storing a new set-up.
   */
  rollup?: {
    own: readonly Property[];
    related(databaseId: string): Promise<Property[]>;
    /** Stores `input`; Undo then goes back to `was`. */
    set(input: RollupInput, was: RollupInput | undefined): Promise<void>;
  };
  /**
   * For a formula (#913): the database's properties, which it reads, and
   * storing new words; Undo then goes back to `was`.
   */
  formula?: {
    own: readonly Property[];
    set(expression: string, was: string): Promise<void>;
  };
  duplicate(): void;
  move(step: -1 | 1): void;
  /** Hides the property in a view (a table's column); left out elsewhere. */
  hide?: () => void;
  remove(): void;
  /** The menu is done: close it, the keyboard back on the value. */
  done(): void;
  /** Says what went wrong once the menu is gone. */
  showError(error: unknown): void;
}

export interface PropertyMenu {
  readonly element: HTMLElement;
  focus(where: MenuFocus): void;
  /**
   * The menu closed: saves a name typed and not yet saved, if it can be
   * one, and drops answers still on their way.
   */
  close(): void;
}

/** "1 value", "3 values". */
const values = (count: number) =>
  count === 1 ? '1 value' : `${count.toLocaleString()} values`;

/** What the confirm says before a type change that loses values. */
function retypeWarning(lost: number, type: PropertyType): string {
  const them = lost === 1 ? 'it' : 'them';
  return `${values(lost)} can't be kept as ${PROPERTY_TYPE_NAMES[type]}. Change anyway? Undo brings ${them} back.`;
}

function typePicker(
  property: Property,
  builtIn = false,
): HTMLElement & { value: string } {
  const stays = builtIn || !canRetypeFrom(property.type);
  const picker = createPicker({
    className: 'field small',
    label: 'Type',
    value: property.type,
    // A relation or person can't come from another type (#1139).
    choices: PROPERTY_TYPES.filter(
      (value) => value === property.type || canRetypeTo(value),
    ).map((value) => ({
      value,
      text: PROPERTY_TYPE_NAMES[value],
      group: isSetByAriadne(value) ? 'Set by Ariadne' : 'Filled in',
    })),
  });
  if (stays) {
    picker.setAttribute('disabled', '');
    picker.title = builtIn
      ? BUILT_IN
      : isLinkType(property.type)
        ? 'A relation or person keeps its type. Add a new property instead.'
        : 'Set by Ariadne, so its type stays. Add a new property instead.';
  }
  return picker;
}

/** Why a built-in property's name and type stay. */
const BUILT_IN = 'Built in, so its name and type stay.';

function nameField(property: Property, builtIn = false): HTMLInputElement {
  const field = el('input', {
    className: 'field small property-menu-name',
    type: 'text',
    value: property.name,
  });
  field.setAttribute('aria-label', 'Property name');
  if (builtIn) {
    field.readOnly = true;
    field.title = BUILT_IN;
  }
  return field;
}

/** A labelled line of the menu: "Type [Text ▾]". */
const line = (label: string, control: HTMLElement) =>
  el(
    'label',
    { className: 'property-menu-line' },
    el('span', { className: 'property-menu-label', textContent: label }),
    control,
  );

export function createPropertyMenu(options: PropertyMenuOptions): PropertyMenu {
  const { property } = options;
  const builtIn = options.builtIn ?? false;
  const name = nameField(property, builtIn);
  const type = typePicker(property, builtIn);
  const problem = el('p', { className: 'property-problem' });
  problem.setAttribute('role', 'alert');
  // A rename sent as the menu closes answers after it is gone.
  const say = (error: unknown) => {
    if (problem.isConnected) problem.textContent = errorText(error);
    else options.showError(error);
  };
  let savedName = property.name;

  function saveName(): void {
    const typed = name.value.replace(/\s+/g, ' ').trim();
    if (typed === savedName || builtIn) return;
    const wrong = propertyNameProblem(typed);
    if (wrong) {
      problem.textContent = wrong;
      return;
    }
    savedName = typed;
    options.rename(typed).catch((error: unknown) => {
      savedName = property.name;
      say(error);
    });
  }
  name.addEventListener('keydown', (event) => {
    // Escape leaves the name as it was; the popover then closes.
    if (event.key === 'Escape') name.value = savedName;
    if (event.key !== 'Enter') return;
    event.preventDefault();
    saveName();
    if (!problem.textContent) options.done();
  });
  name.addEventListener('input', () => {
    problem.textContent = '';
  });
  name.addEventListener('blur', saveName);

  const confirm = retypeConfirm(type, property, options, say);
  type.addEventListener('change', () =>
    confirm.ask(type.value as PropertyType),
  );

  const format = builtIn ? undefined : numberFormat(property, options, say);
  const rollup = rollupFields(property, options, say);
  const formula = formulaField(property, options, say);
  const actions = actionList(options);
  const element = el(
    'div',
    { className: 'property-menu' },
    name,
    line('Type', type),
    ...(format ? [line('Format', format)] : []),
    ...(property.type === 'relation'
      ? [
          line(
            'Links to',
            el('span', {
              className: 'property-menu-value',
              textContent: relationWords(property),
            }),
          ),
        ]
      : []),
    ...(rollup ? [rollup.element] : []),
    ...(formula ? [line('Formula', formula.field.element)] : []),
    confirm.element,
    problem,
    actions.element,
  );
  element.setAttribute('role', 'dialog');
  element.setAttribute('aria-label', `${property.name}: property`);
  return {
    element,
    focus(where) {
      if (where === 'type' && !type.hasAttribute('disabled')) type.focus();
      else if (where === 'delete') actions.armDelete();
      else {
        name.focus();
        name.select();
      }
    },
    close() {
      saveName();
      rollup?.close();
      formula?.close();
    },
  };
}

/** What a rollup reads and does, stored as it is picked; none for others. */
function rollupFields(
  property: Property,
  options: PropertyMenuOptions,
  say: (error: unknown) => void,
): RollupFields | undefined {
  const set = options.rollup;
  if (property.type !== 'rollup' || !set) return undefined;
  const fields = createRollupFields({
    own: set.own,
    related: (id) => set.related(id),
    value: property.options.rollup,
    showError: say,
  });
  // Undo goes one step back: to what this menu stored last.
  let stored = property.options.rollup;
  fields.onChange((input) => {
    const was = stored;
    stored = input;
    set.set(input, was).catch((error: unknown) => {
      stored = was;
      say(error);
    });
  });
  return fields;
}

/**
 * A formula's words, stored on Enter or when the menu closes, if they
 * changed and have no mistake; none for other properties.
 */
function formulaField(
  property: Property,
  options: PropertyMenuOptions,
  say: (error: unknown) => void,
): { field: FormulaField; close(): void } | undefined {
  const set = options.formula;
  if (property.type !== 'formula' || !set) return undefined;
  let stored = property.options.formula?.expression ?? '';
  const save = (): boolean => {
    const words = field.value();
    if (words === stored) return true;
    const problem = field.check();
    if (problem) {
      say(new Error(`The formula wasn't changed: ${problem}`));
      return false;
    }
    const was = stored;
    stored = words;
    set.set(words, was).catch((error: unknown) => {
      stored = was;
      say(error);
    });
    return true;
  };
  const field = createFormulaField({
    own: () => set.own,
    self: () => ({ id: property.id, name: property.name }),
    value: stored,
    submit: () => {
      if (save()) options.done();
    },
  });
  // Escape (with no suggestions open) leaves the formula as it was, as it
  // does a name; the popover then closes.
  field.input.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    field.input.value = stored;
    field.check();
  });
  return {
    field,
    close() {
      field.close();
      save();
    },
  };
}

/** The confirm under the type: what a change loses, and Change type or Cancel. */
function retypeConfirm(
  type: HTMLElement & { value: string },
  property: Property,
  options: PropertyMenuOptions,
  say: (error: unknown) => void,
): { element: HTMLElement; ask(to: PropertyType): void } {
  const words = el('p', { className: 'property-menu-warning' });
  let target: PropertyType | undefined;
  let busy = false;
  const go = (to: PropertyType) => {
    busy = true;
    change.textContent = 'Changing type…';
    change.setAttribute('aria-disabled', 'true');
    return options
      .retype(to)
      .then(() => options.done())
      .catch((error: unknown) => {
        cancel();
        say(error);
      })
      .finally(() => {
        busy = false;
        change.textContent = 'Change type';
        change.removeAttribute('aria-disabled');
      });
  };
  const change = button(
    'Change type',
    () => {
      if (target && !busy) void go(target);
    },
    { className: 'small primary' },
  );
  const cancel = () => {
    target = undefined;
    element.hidden = true;
    type.value = property.type;
    type.focus();
  };
  const element = el(
    'div',
    { className: 'property-menu-confirm' },
    words,
    el(
      'div',
      { className: 'property-menu-confirm-actions' },
      button('Cancel', cancel, { className: 'small quiet' }),
      change,
    ),
  );
  element.hidden = true;
  return {
    element,
    ask(to) {
      if (to === property.type) return;
      type.setAttribute('aria-busy', 'true');
      options
        .previewRetype(to)
        .then((lost) => {
          // Picked another type meanwhile: that one's answer counts.
          if (type.value !== to) return;
          // The busy mark stays until the change itself is in.
          if (lost === 0) return go(to);
          target = to;
          words.textContent = retypeWarning(lost, to);
          element.hidden = false;
          change.focus();
        })
        .catch((error: unknown) => {
          type.value = property.type;
          say(error);
        })
        .finally(() => type.removeAttribute('aria-busy'));
    },
  };
}

/** A number's format picker, or nothing for other types. */
function numberFormat(
  property: Property,
  options: PropertyMenuOptions,
  say: (error: unknown) => void,
): HTMLElement | undefined {
  // A formula takes a number's format when it comes to a number (#913).
  const numeric =
    property.type === 'number' ||
    (property.type === 'formula' &&
      property.options.formula?.result?.type === 'number');
  if (!numeric) return undefined;
  const picker = createPicker({
    className: 'field small',
    label: 'Format',
    value: formatOf(property.options),
    choices: formatChoices(),
  });
  let shown = picker.value;
  picker.addEventListener('change', () => {
    const before = shown;
    shown = picker.value;
    options
      .setFormat(NUMBER_FORMATS[picker.value]?.options ?? {})
      .catch((error: unknown) => {
        shown = before;
        picker.value = before;
        say(error);
      });
  });
  return picker;
}

/** Duplicate, Move up, Move down and Delete, as menu items. */
function actionList(options: PropertyMenuOptions): {
  element: HTMLElement;
  armDelete(): void;
} {
  const item = (text: string, run: () => void, why?: string) => {
    const action = button(
      text,
      () => {
        if (action.getAttribute('aria-disabled') === 'true') return;
        run();
      },
      { className: 'menu-item property-menu-item' },
    );
    if (why) {
      action.setAttribute('aria-disabled', 'true');
      action.title = why;
    }
    return action;
  };
  const remove = item('Delete', () => undefined);
  remove.classList.add('danger');
  remove.setAttribute('aria-label', `Delete ${options.property.name}`);
  armOnce(remove, {
    armedText: 'Confirm delete',
    armedLabel: `Confirm delete ${options.property.name} from every row`,
    onConfirm: options.remove,
  });
  const { sort, sorted, builtIn = false } = options;
  const sorts = sort
    ? [
        item('Sort ascending', () => sort('ascending')),
        item('Sort descending', () => sort('descending')),
        ...(sorted ? [item('Remove sort', () => sort(null))] : []),
      ]
    : [];
  const element = el(
    'div',
    { className: 'property-menu-actions' },
    ...sorts,
    ...(builtIn
      ? []
      : [item('Duplicate', options.duplicate, options.fullText)]),
    item(
      options.sideways ? 'Move left' : 'Move up',
      () => options.move(-1),
      options.canMoveUp ? undefined : 'It is first already.',
    ),
    item(
      options.sideways ? 'Move right' : 'Move down',
      () => options.move(1),
      options.canMoveDown ? undefined : 'It is last already.',
    ),
    ...(options.hide ? [item('Hide in view', options.hide)] : []),
    ...(builtIn ? [] : [remove]),
  );
  return {
    element,
    armDelete() {
      if (builtIn) return;
      remove.focus();
      remove.click();
    },
  };
}
