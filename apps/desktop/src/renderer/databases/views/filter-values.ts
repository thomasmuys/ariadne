import {
  DATE_SPANS,
  parseNumber,
  RELATIVE_DAYS,
  type FilterCondition,
  type FilterValue,
} from '@ariadne/contracts';
import { today, type Field } from '@ariadne/database';
import { createDatePicker } from '../../date-picker/date-picker.ts';
import { el } from '../../dom.ts';
import { knownPeople, linkCandidates } from '../link-names.ts';
import type { PickerChoice } from '../../picker/choices.ts';
import { createPicker } from '../../picker/picker.ts';
import {
  AUTHOR_WORDS,
  RELATIVE_DAY_WORDS,
  SPAN_WORDS,
  takesNoValue,
} from './filter-words.ts';

/*
 * The control a filter's value is set with (#997), by the property's type:
 * words or a number in a field, an option, a tick, an author, a linked row
 * or a person (#1139), or a day (relative, exact, or a span for is within)
 * from pickers.
 */

/** How long typing waits before the rows follow. */
const TYPING_MS = 250;

export interface ValueControlOptions {
  field: Field;
  condition: FilterCondition;
  /** What the controls' focus keys start with. */
  key: string;
  /** Sets the value (undefined: none yet); `redraw` when the controls change. */
  set(value: FilterValue | undefined, redraw: boolean): void;
  /** Puts the keyboard on the control with focus key `key` once drawn. */
  focus(key: string): void;
}

/** The choices a value picker offers for `field`, if it picks. */
function valueChoices(
  field: Field,
  condition: FilterCondition,
): PickerChoice[] | undefined {
  switch (field.type) {
    case 'select':
    case 'status':
    case 'multiSelect':
      return (field.options.choices ?? []).map((c) => ({
        value: c.id,
        text: c.name,
      }));
    case 'checkbox':
      return [
        { value: 'true', text: 'Checked' },
        { value: 'false', text: 'Not checked' },
      ];
    case 'createdBy':
    case 'editedBy':
      return Object.entries(AUTHOR_WORDS).map(([value, text]) => ({
        value,
        text,
      }));
    case 'date':
    case 'createdTime':
    case 'editedTime':
      return dayChoices(condition);
    case 'relation':
      return linkChoices(field);
    case 'person':
      return knownPeople();
    default:
      return undefined;
  }
}

/** Most rows, tasks or pages a relation's filter offers. */
const MAX_LINK_CHOICES = 1000;

/** What a relation can link, by title, for its filter's picker. */
function linkChoices(field: Field): PickerChoice[] {
  return linkCandidates(field)
    .map((chip) => ({ value: chip.id, text: chip.title }))
    .sort((a, b) => a.text.localeCompare(b.text))
    .slice(0, MAX_LINK_CHOICES);
}

function dayChoices(condition: FilterCondition): PickerChoice[] {
  if (condition.operator === 'is_within') {
    return DATE_SPANS.map((value) => ({ value, text: SPAN_WORDS[value] }));
  }
  return [
    ...RELATIVE_DAYS.map((value) => ({
      value,
      text: RELATIVE_DAY_WORDS[value],
    })),
    { value: 'exact', text: 'Exact day' },
  ];
}

const isDay = (value: unknown): value is string =>
  typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);

/** A field for words or a number, applied after a pause in typing. */
function textValue({ field, condition, key, set }: ValueControlOptions) {
  const number = field.type === 'number' || field.type === 'id';
  const input = el('input', {
    className: 'field small db-filter-text',
    type: 'text',
    value: condition.value === undefined ? '' : String(condition.value),
    placeholder: number ? 'A number' : 'Words',
  });
  input.setAttribute('aria-label', `${field.name} value`);
  if (number) input.inputMode = 'decimal';
  input.dataset.focusKey = `${key}-value`;
  let typing: ReturnType<typeof setTimeout> | undefined;
  const apply = () => {
    clearTimeout(typing);
    const words = input.value;
    if (!number) {
      set(words, false);
      return;
    }
    const parsed = parseNumber(words);
    const problem = words.trim() !== '' && parsed === undefined;
    input.setAttribute('aria-invalid', String(problem));
    if (!problem) set(parsed, false);
  };
  input.addEventListener('input', () => {
    clearTimeout(typing);
    typing = setTimeout(apply, TYPING_MS);
  });
  input.addEventListener('change', apply);
  return input;
}

/** A picker of the choices, and a day beside it for an exact day. */
function pickedValue(
  options: ValueControlOptions,
  choices: PickerChoice[],
): HTMLElement[] {
  const { field, condition, key, set } = options;
  const exact = isDay(condition.value);
  const picker = createPicker({
    className: 'field small',
    label: `${field.name} value`,
    value: exact ? 'exact' : String(condition.value ?? ''),
    placeholder: choices.length === 0 ? 'No options yet' : 'Pick one',
    choices,
  });
  picker.dataset.focusKey = `${key}-value`;
  picker.addEventListener('change', () => {
    if (picker.value === 'exact') {
      set(today(), true);
      options.focus(`${key}-day`);
      return;
    }
    set(
      field.type === 'checkbox' ? picker.value === 'true' : picker.value,
      false,
    );
  });
  if (!exact) return [picker];
  const day = createDatePicker({
    className: 'field small',
    label: `${field.name} day`,
    value: String(condition.value),
    clearable: false,
  });
  day.dataset.focusKey = `${key}-day`;
  day.addEventListener('change', () => {
    if (day.value) set(day.value, false);
  });
  return [picker, day];
}

/** The controls that set a condition's value; none for empty or not. */
export function valueControls(options: ValueControlOptions): HTMLElement[] {
  if (takesNoValue(options.condition.operator)) return [];
  const choices = valueChoices(options.field, options.condition);
  return choices ? pickedValue(options, choices) : [textValue(options)];
}
