import {
  isSetByAriadne,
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
import { createRollupFields, type RollupFields } from './rollup-fields.ts';

/*
 * The form behind Add a property (#933): a name and a type. It opens in a
 * popover under the button; Enter in the name adds.
 */

/** A number's format as Add a property picks it. */
export type NumberOptions = Pick<PropertyOptions, 'numberFormat' | 'currency'>;

/** What a relation links to, or what a rollup reads and does. */
interface Linked {
  relation?: RelationInput;
  rollup?: RollupInput;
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
  /** The database's properties, whose relations a rollup reads (#1140). */
  own?: () => readonly Property[];
  /** The properties of a database a relation links. */
  related?: (databaseId: string) => Promise<Property[]>;
  /** Says what went wrong reading a related database. */
  showError?: (error: unknown) => void;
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
function relationFields(databaseId: string | undefined) {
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
    label.hidden = !target.value.startsWith('database:');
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
        twoWay: twoWay.checked,
      };
    },
  };
}

export function createAddPropertyForm({
  add,
  databaseId,
  own = () => [],
  related = () => Promise.resolve([]),
  showError = () => undefined,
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
    choices: PROPERTY_TYPES.map((value) => ({
      value,
      text: PROPERTY_TYPE_NAMES[value],
      group: isSetByAriadne(value) ? 'Set by Ariadne' : 'Filled in',
    })),
  });
  const format = createPicker({
    className: 'field small',
    label: 'Format',
    value: 'plain',
    choices: formatChoices(),
  });
  format.hidden = true;
  const relation = relationFields(databaseId);
  relation.box.hidden = true;
  const rollupBox = el('div', { className: 'add-property-rollup' });
  rollupBox.hidden = true;
  let rollup: RollupFields | undefined;
  type.addEventListener('change', () => {
    format.hidden = type.value !== 'number';
    relation.box.hidden = type.value !== 'relation';
    rollupBox.hidden = type.value !== 'rollup';
    // Made when first picked, from the relations the database has then.
    if (type.value === 'rollup' && !rollup) {
      rollup = createRollupFields({ own: own(), related, showError });
      rollupBox.append(rollup.element);
    }
  });
  const problem = el('p', { className: 'property-problem' });
  problem.setAttribute('role', 'alert');
  const submit = button('Add', () => void send(), { className: 'small' });
  let busy = false;

  async function send(): Promise<void> {
    if (busy) return;
    const wrong = propertyNameProblem(name.value);
    if (wrong) {
      problem.textContent = wrong;
      name.focus();
      return;
    }
    busy = true;
    submit.textContent = 'Adding…';
    submit.setAttribute('aria-disabled', 'true');
    try {
      const kind = type.value as PropertyType;
      const set = kind === 'rollup' ? rollup?.input() : undefined;
      await add(
        name.value.replace(/\s+/g, ' ').trim(),
        kind,
        kind === 'number' ? (NUMBER_FORMATS[format.value]?.options ?? {}) : {},
        {
          ...(kind === 'relation' ? { relation: relation.input() } : {}),
          ...(set ? { rollup: set } : {}),
        },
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
    format,
    relation.box,
    rollupBox,
    problem,
  );
  element.setAttribute('role', 'dialog');
  element.setAttribute('aria-label', 'Add a property');
  return {
    element,
    focus: () => name.focus(),
    close: () => rollup?.close(),
  };
}
