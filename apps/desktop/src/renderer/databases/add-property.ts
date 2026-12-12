import {
  isSetByAriadne,
  PROPERTY_TYPE_NAMES,
  PROPERTY_TYPES,
  PropertyName,
  type PropertyOptions,
  type PropertyType,
} from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { createPicker } from '../picker/picker.ts';

/*
 * The form behind Add a property (#933): a name and a type. It opens in a
 * popover under the button; Enter in the name adds.
 */

/** A number's format as Add a property picks it. */
export type NumberOptions = Pick<PropertyOptions, 'numberFormat' | 'currency'>;

export interface AddPropertyOptions {
  /** Adds the property; rejects with words to show when it can't. */
  add(name: string, type: PropertyType, options: NumberOptions): Promise<void>;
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
}

/** The name as typed, or why it can't be one. */
export function propertyNameProblem(name: string): string | undefined {
  const parsed = PropertyName.safeParse(name);
  return parsed.success ? undefined : parsed.error.issues[0]?.message;
}

export function createAddPropertyForm({
  add,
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
  type.addEventListener('change', () => {
    format.hidden = type.value !== 'number';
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
      await add(
        name.value.replace(/\s+/g, ' ').trim(),
        kind,
        kind === 'number' ? (NUMBER_FORMATS[format.value]?.options ?? {}) : {},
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
    problem,
  );
  element.setAttribute('role', 'dialog');
  element.setAttribute('aria-label', 'Add a property');
  return { element, focus: () => name.focus() };
}
