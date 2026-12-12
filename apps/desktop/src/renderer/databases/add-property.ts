import {
  isSetByAriadne,
  tasksCanHave,
  PROPERTY_TYPE_NAMES,
  PROPERTY_TYPES,
  PropertyName,
  type Property,
  type PropertyOptions,
  type PropertyType,
  type RelationInput,
  type RollupInput,
} from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { createPicker } from '../picker/picker.ts';
import { relationTargets } from './link-names.ts';
import { createFormulaField, type FormulaField } from './formula-field.ts';
import { createRollupFields, type RollupFields } from './rollup-fields.ts';

/*
 * The form behind Add a property (#933): a name and a type. It opens in a
 * popover under the button; Enter in the name adds.
 */

/** A number's format as Add a property picks it. */
export type NumberOptions = Pick<PropertyOptions, 'numberFormat' | 'currency'>;

/** What a relation links to, what a rollup reads and does, or a formula's words. */
interface Linked {
  relation?: RelationInput;
  rollup?: RollupInput;
  formula?: string;
}

export interface AddPropertyOptions {
  /** Adds the property; rejects with words to show when it can't. */
  add(
    name: string,
    type: PropertyType,
    options: NumberOptions,
    linked: Linked,
  ): Promise<void>;
  /** The database the property goes on, which a relation may link to. */
  databaseId?: string | undefined;
  /**
   * The database's properties, whose relations a rollup reads (#1140) and
   * which a formula reads (#913).
   */
  own?: () => readonly Property[];
  /** The properties of a database a relation links. */
  related?: (databaseId: string) => Promise<Property[]>;
  /** Says what went wrong reading a related database. */
  showError?: (error: unknown) => void;
  /**
   * The property goes on a project's tasks (#1162): only the types tasks
   * can have, and a relation links one way.
   */
  ofTasks?: boolean | undefined;
}

/** The formats a number can take, by picker value. */
export const NUMBER_FORMATS: Record<
  string,
  { text: string; options: NumberOptions }
> = {
  plain: { text: 'Number', options: {} },
  comma: { text: 'Number with commas', options: { numberFormat: 'comma' } },
  percent: { text: 'Percent', options: { numberFormat: 'percent' } },
  eur: { text: 'Euro', options: { numberFormat: 'currency', currency: 'EUR' } },
  usd: {
    text: 'US dollar',
    options: { numberFormat: 'currency', currency: 'USD' },
  },
  gbp: {
    text: 'Pound sterling',
    options: { numberFormat: 'currency', currency: 'GBP' },
  },
  progress: { text: 'Progress bar', options: { numberFormat: 'progress' } },
};

/** The number formats as a picker's choices. */
export const formatChoices = () =>
  Object.entries(NUMBER_FORMATS).map(([value, { text }]) => ({ value, text }));

/** The picker value for a number's `options`: plain when none fits. */
export function formatOf(options: NumberOptions): string {
  const found = Object.entries(NUMBER_FORMATS).find(
    ([, format]) =>
      (format.options.numberFormat ?? 'plain') ===
        (options.numberFormat ?? 'plain') &&
      (format.options.currency ?? 'EUR') === (options.currency ?? 'EUR'),
  );
  return found?.[0] ?? 'plain';
}

export interface AddPropertyForm {
  readonly element: HTMLElement;
  focus(): void;
  /** The form closed: answers still on their way are dropped. */
  close(): void;
}

/** The name as typed, or why it can't be one. */
export function propertyNameProblem(name: string): string | undefined {
  const parsed = PropertyName.safeParse(name);
  return parsed.success ? undefined : parsed.error.issues[0]?.message;
}

/** The relation's target and two-way box, shown for a relation only. */
function relationFields(databaseId: string | undefined, oneWay: boolean) {
  const choices = relationTargets(databaseId);
  const target = createPicker({
    className: 'field small',
    label: 'Links to',
    value: choices[0]?.value ?? 'tasks',
    choices,
  });
  const twoWay = el('input', { type: 'checkbox' });
  const label = el(
    'label',
    { className: 'add-property-two-way' },
    twoWay,
    'Show on the other database too',
  );
  const sync = () => {
    label.hidden = oneWay || !target.value.startsWith('database:');
  };
  target.addEventListener('change', sync);
  sync();
  const box = el('div', { className: 'add-property-relation' }, target, label);
  return {
    box,
    /** What the relation links to, as picked. */
    input(): RelationInput {
      const value = target.value;
      if (value === 'tasks' || value === 'pages') return { to: value };
      return {
        to: 'database',
        databaseId: value.slice('database:'.length),
        twoWay: !oneWay && twoWay.checked,
      };
    },
  };
}

/** What each type asks for besides a name, shown for that type only. */
function typeFields(
  type: HTMLElement & { value: string },
  {
    databaseId,
    ofTasks,
    own,
    related,
    showError,
    name,
    send,
  }: Required<Pick<AddPropertyOptions, 'own' | 'related' | 'showError'>> & {
    databaseId: string | undefined;
    ofTasks: boolean;
    name: () => string;
    send: () => void;
  },
) {
  const format = createPicker({
    className: 'field small',
    label: 'Format',
    value: 'plain',
    choices: formatChoices(),
  });
  format.hidden = true;
  const relation = relationFields(databaseId, ofTasks);
  relation.box.hidden = true;
  const rollupBox = el('div', { className: 'add-property-rollup' });
  rollupBox.hidden = true;
  let rollup: RollupFields | undefined;
  const formulaBox = el('div', { className: 'add-property-formula' });
  formulaBox.hidden = true;
  let formula: FormulaField | undefined;
  type.addEventListener('change', () => {
    format.hidden = type.value !== 'number';
    relation.box.hidden = type.value !== 'relation';
    rollupBox.hidden = type.value !== 'rollup';
    formulaBox.hidden = type.value !== 'formula';
    // Made when first picked, from the relations the database has then.
    if (type.value === 'rollup' && !rollup) {
      rollup = createRollupFields({ own: own(), related, showError });
      rollupBox.append(rollup.element);
    }
    if (type.value === 'formula' && !formula) {
      formula = createFormulaField({
        own,
        self: () => ({ id: '', name: name() }),
        submit: send,
      });
      formulaBox.append(formula.element);
    }
  });
  return {
    elements: [format, relation.box, rollupBox, formulaBox],
    /** What is wrong with a formula's words, its field then focused. */
    problem(kind: PropertyType): string | undefined {
      const words = kind === 'formula' ? formula?.check() : undefined;
      if (words) formula?.focus();
      return words;
    },
    options: (kind: PropertyType): NumberOptions =>
      kind === 'number' ? (NUMBER_FORMATS[format.value]?.options ?? {}) : {},
    linked(kind: PropertyType): Linked {
      const set = kind === 'rollup' ? rollup?.input() : undefined;
      return {
        ...(kind === 'relation' ? { relation: relation.input() } : {}),
        ...(set ? { rollup: set } : {}),
        ...(kind === 'formula' && formula ? { formula: formula.value() } : {}),
      };
    },
    close() {
      rollup?.close();
      formula?.close();
    },
  };
}

export function createAddPropertyForm({
  add,
  databaseId,
  own = () => [],
  related = () => Promise.resolve([]),
  showError = () => undefined,
  ofTasks = false,
}: AddPropertyOptions): AddPropertyForm {
  const name = el('input', {
    className: 'field small',
    type: 'text',
    placeholder: 'Property name',
  });
  name.setAttribute('aria-label', 'Property name');
  const type = createPicker({
    className: 'field small',
    label: 'Type',
    value: 'text',
    choices: PROPERTY_TYPES.filter(
      (value) => !ofTasks || tasksCanHave(value),
    ).map((value) => ({
      value,
      text: PROPERTY_TYPE_NAMES[value],
      group: isSetByAriadne(value) ? 'Set by Ariadne' : 'Filled in',
    })),
  });
  const fields = typeFields(type, {
    databaseId,
    ofTasks,
    own,
    related,
    showError,
    name: () => name.value.trim(),
    send: () => void send(),
  });
  const problem = el('p', { className: 'property-problem' });
  problem.setAttribute('role', 'alert');
  const submit = button('Add', () => void send(), { className: 'small' });
  let busy = false;

  async function send(): Promise<void> {
    if (busy) return;
    const kind = type.value as PropertyType;
    const wrong = propertyNameProblem(name.value);
    if (wrong) {
      problem.textContent = wrong;
      name.focus();
      return;
    }
    const words = fields.problem(kind);
    if (words) {
      problem.textContent = words;
      return;
    }
    busy = true;
    submit.textContent = 'Adding…';
    submit.setAttribute('aria-disabled', 'true');
    try {
      await add(
        name.value.replace(/\s+/g, ' ').trim(),
        kind,
        fields.options(kind),
        fields.linked(kind),
      );
    } catch (error) {
      problem.textContent = errorText(error);
      name.focus();
    } finally {
      busy = false;
      submit.textContent = 'Add';
      submit.removeAttribute('aria-disabled');
    }
  }

  name.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void send();
    }
  });
  name.addEventListener('input', () => {
    problem.textContent = '';
  });

  const element = el(
    'div',
    { className: 'add-property' },
    el('div', { className: 'add-property-fields' }, name, type, submit),
    ...fields.elements,
    problem,
  );
  element.setAttribute('role', 'dialog');
  element.setAttribute('aria-label', 'Add a property');
  return {
    element,
    focus: () => name.focus(),
    close: () => fields.close(),
  };
}
