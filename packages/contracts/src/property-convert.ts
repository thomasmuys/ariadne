import { FieldChoiceName } from './custom-fields.ts';
import {
  DayOrTime,
  hasChoices,
  isLinkType,
  isSetByAriadne,
  MAX_PROPERTY_CHOICES,
  type Property,
  type PropertyChoice,
  type PropertyOptions,
  type PropertyType,
  type PropertyValue,
} from './databases.ts';
import {
  dateValueText,
  isEmptyValue,
  nextChoiceColor,
  parseNumber,
  parsePropertyText,
  propertyValueProblem,
  rowIdText,
} from './property-values.ts';

/*
 * Changing a property's type (#934): what each row's value becomes, and how
 * many values the new type can't hold. The host runs it both to say what a
 * change would lose and to make it, so the two always agree.
 */

type Shape = Pick<Property, 'name' | 'type' | 'options'>;

/** One row's stored value. */
export interface RowValue {
  rowId: string;
  value: PropertyValue;
}

/** What a property of the new type starts with, and its rows' values. */
export interface Converted {
  options: PropertyOptions;
  values: RowValue[];
  /** Rows whose value the new type can't hold, whole or in part. */
  lost: number;
}

/** The new type, and a number's format when it is a number. */
export interface Retype {
  type: PropertyType;
  options?: Pick<PropertyOptions, 'numberFormat' | 'currency'> | undefined;
}

/**
 * Whether a property of `type` can take another type. The times and authors
 * Ariadne reads from the row are never stored, so there is nothing to carry
 * over: add a new property instead.
 */
export const canRetypeFrom = (type: PropertyType): boolean =>
  (!isSetByAriadne(type) || type === 'id') && !isLinkType(type);

/**
 * Whether a property can become `type`. A relation and a person hold ids
 * that no other value turns into, and a relation needs to know what it
 * links to, a rollup what it reads and a formula its words: add one
 * instead (#1139, #1140, #913).
 */
export const canRetypeTo = (type: PropertyType): boolean =>
  !isLinkType(type) && type !== 'rollup' && type !== 'formula';

const fold = (name: string) => name.toLocaleLowerCase();

const TRUE_WORDS = /^(yes|true|y|x|1|on|done|✓)$/i;
const FALSE_WORDS = /^(no|false|n|0|off)$/i;

/** A stored value in words, as a text property would hold it. */
function wordsOf(from: Shape, value: PropertyValue): string {
  if (hasChoices(from.type)) return namesOf(from, value, false).join(', ');
  if (typeof value === 'number') {
    return from.type === 'id' ? rowIdText(from.options, value) : String(value);
  }
  if (typeof value === 'boolean') return value ? 'Yes' : '';
  if (typeof value === 'object' && !Array.isArray(value)) {
    return dateValueText(value);
  }
  return Array.isArray(value) ? value.join(', ') : value;
}

/** The option names a value brings to a select, status or multi-select. */
function namesOf(from: Shape, value: PropertyValue, many: boolean): string[] {
  if (hasChoices(from.type)) {
    const byId = new Map((from.options.choices ?? []).map((c) => [c.id, c]));
    return (Array.isArray(value) ? value : [value])
      .map((id) => (typeof id === 'string' ? byId.get(id)?.name : undefined))
      .filter((name) => name !== undefined);
  }
  const words = wordsOf(from, value);
  const parts = many ? words.split(',') : [words];
  return parts.map((part) => part.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

/** The options a select, status or multi-select keeps from what it was. */
function startingChoices(from: Shape, to: PropertyType): PropertyChoice[] {
  if (!hasChoices(from.type)) return [];
  return (from.options.choices ?? []).map((choice) => {
    const { group, ...rest } = choice;
    return to === 'status' ? { ...rest, group: group ?? 'todo' } : rest;
  });
}

/** Finds options by name, making new ones while there is room. */
function choiceMaker(
  choices: PropertyChoice[],
  type: PropertyType,
  newId: () => string,
): (name: string) => string | undefined {
  return (name) => {
    const found = choices.find((c) => fold(c.name) === fold(name));
    if (found) return found.id;
    if (choices.length >= MAX_PROPERTY_CHOICES) return undefined;
    if (!FieldChoiceName.safeParse(name).success) return undefined;
    const choice: PropertyChoice = {
      id: newId(),
      name,
      color: nextChoiceColor(choices),
      ...(type === 'status' ? { group: 'todo' as const } : {}),
    };
    choices.push(choice);
    return choice.id;
  };
}

function toChoices(
  from: Shape,
  to: PropertyType,
  values: readonly RowValue[],
  newId: () => string,
): Converted {
  const many = to === 'multiSelect';
  const choices = startingChoices(from, to);
  const find = choiceMaker(choices, to, newId);
  const kept: RowValue[] = [];
  let lost = 0;
  for (const { rowId, value } of values) {
    const names = namesOf(from, value, many);
    const ids = [...new Set(names.map(find))];
    const found = ids.filter((id) => id !== undefined);
    const keep = many ? found : found.slice(0, 1);
    if (keep.length < ids.length) lost += 1;
    if (keep.length === 0) continue;
    kept.push({ rowId, value: many ? keep : (keep[0] ?? '') });
  }
  return { options: { choices }, values: kept, lost };
}

/** A checkbox from a value: ticked, left empty, or not a tick at all. */
function tickOf(from: Shape, value: PropertyValue): boolean | undefined | null {
  if (typeof value === 'boolean') return value;
  if (typeof value === 'number') return value !== 0;
  const words = wordsOf(from, value).trim();
  if (TRUE_WORDS.test(words)) return true;
  return words === '' || FALSE_WORDS.test(words) ? undefined : null;
}

/** A value of a type without options, or null when it can't be one. */
function convertOne(
  from: Shape,
  to: Shape,
  value: PropertyValue,
): PropertyValue | undefined | null {
  switch (to.type) {
    case 'number':
      if (typeof value === 'number') return value;
      if (typeof value === 'boolean') return value ? 1 : undefined;
      return parseNumber(wordsOf(from, value)) ?? null;
    case 'checkbox': {
      const tick = tickOf(from, value);
      return tick === false ? undefined : tick;
    }
    case 'date': {
      const words = wordsOf(from, value).trim();
      return DayOrTime.safeParse(words).success ? { start: words } : null;
    }
    default: {
      const parsed = parsePropertyText(to, wordsOf(from, value));
      // Blank words (an option deleted meanwhile) leave the row empty.
      if (parsed.problem !== undefined) return null;
      return parsed.value ?? undefined;
    }
  }
}

function toPlain(from: Shape, to: Shape, values: readonly RowValue[]) {
  const kept: RowValue[] = [];
  let lost = 0;
  for (const { rowId, value } of values) {
    const next = convertOne(from, to, value);
    if (next === null) lost += 1;
    else if (next !== undefined && !isEmptyValue(next)) {
      // Whatever the rules above make must still pass the type's own check.
      if (propertyValueProblem(to, next)) lost += 1;
      else kept.push({ rowId, value: next });
    }
  }
  return { options: to.options, values: kept, lost };
}

/**
 * `from`'s values as values of the new type: text turns into options (a
 * multi-select splits it at commas), options into their names, a number into
 * its digits and back, a multi-select's first option into a select's.
 * Values the new type can't hold are left out and counted. Ariadne's own
 * types start empty: an ID numbers the rows afresh.
 */
export function convertProperty(
  from: Shape,
  to: Retype,
  values: readonly RowValue[],
  newId: () => string,
): Converted {
  const stored = values.filter(({ value }) => !isEmptyValue(value));
  if (to.type === from.type) {
    const options =
      to.type === 'number' && to.options
        ? { ...to.options }
        : { ...from.options };
    return { options, values: [...stored], lost: 0 };
  }
  if (isSetByAriadne(to.type)) {
    return { options: {}, values: [], lost: stored.length };
  }
  if (hasChoices(to.type)) return toChoices(from, to.type, stored, newId);
  const options = to.type === 'number' ? { ...to.options } : {};
  return toPlain(from, { ...from, type: to.type, options }, stored);
}
