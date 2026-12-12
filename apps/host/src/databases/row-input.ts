import {
  hasChoices,
  isSetByAriadne,
  parsePropertyText,
  propertyValueProblem,
  type Property,
  type PropertyChoice,
  type PropertyValue,
} from '@ariadne/contracts';
import { PageError } from '../page-rows.ts';

/*
 * Values as agents and front matter give them (#935): properties by name,
 * options by name, dates and numbers as words. Each becomes the value the
 * store keeps, checked by the same rules as the app's own edits.
 */

/** What an agent gives for a property: words, a number, a tick, option names, or null for none. */
export type InputValue = string | number | boolean | string[] | null;

/** One row's values as given, by property name or id. */
export interface InputChange {
  rowId: string;
  values: Readonly<Record<string, InputValue>>;
}

/** Whether two names are the same but for case. */
export const sameName = (a: string, b: string) =>
  a.toLocaleLowerCase() === b.toLocaleLowerCase();

const YES = /^(yes|true|y|x|1|on|✓)$/i;
const NO = /^(no|false|n|0|off)?$/i;

/** The property `ref` names, by its id or its name in any case. */
export function findProperty(
  properties: readonly Property[],
  ref: string,
): Property {
  const found =
    properties.find((p) => p.id === ref) ??
    properties.find((p) => sameName(p.name, ref.trim()));
  if (!found) {
    const names = properties.map((p) => p.name).join(', ');
    throw new PageError(
      `This database has no property ${ref}.${names ? ` Its properties: ${names}.` : ''}`,
    );
  }
  return found;
}

/** The option names `input` picks, for a property with options. */
function namesOf(property: Property, input: InputValue): string[] {
  if (Array.isArray(input)) return input.map((name) => name.trim());
  if (typeof input !== 'string') {
    throw new PageError(`${property.name} takes the name of an option.`);
  }
  return [input.trim()];
}

/** The option of `property` named (or with id) `name`, if it has one. */
export const choiceNamed = (
  property: Pick<Property, 'options'>,
  name: string,
): PropertyChoice | undefined =>
  property.options.choices?.find((c) => c.id === name) ??
  property.options.choices?.find((c) => sameName(c.name, name));

/** The options `input` names that `property` doesn't have yet. */
export function missingChoices(
  property: Property,
  input: InputValue,
): string[] {
  if (!hasChoices(property.type) || isBlank(input)) return [];
  const names = namesOf(property, input).filter((n) => n !== '');
  return names.filter((name) => !choiceNamed(property, name));
}

const isBlank = (input: InputValue): boolean =>
  input === null ||
  (typeof input === 'string' && input.trim() === '') ||
  (Array.isArray(input) && input.every((name) => name.trim() === ''));

/** A date as words: `2026-12-11`, `2026-12-11 14:30`, or two of them with `→` between. */
function dateOf(property: Property, input: InputValue): PropertyValue {
  if (typeof input !== 'string') {
    throw new PageError(`${property.name} takes a date like 2026-12-31.`);
  }
  const [start = '', end, extra] = input
    .split(/\s*(?:→|->)\s*/)
    .map((part) => part.trim().replace(/\s+/, 'T'));
  if (extra !== undefined) {
    throw new PageError(`${property.name} takes one date, or two with →.`);
  }
  return end === undefined ? { start } : { start, end };
}

/** A tick from words: yes, true, x, or no, false, nothing; else undefined. */
export function tickFrom(words: string): boolean | undefined {
  if (YES.test(words.trim())) return true;
  return NO.test(words.trim()) ? false : undefined;
}

function tickOf(property: Property, input: InputValue): boolean {
  if (typeof input === 'boolean') return input;
  const tick = typeof input === 'string' ? tickFrom(input) : undefined;
  if (tick === undefined)
    throw new PageError(`${property.name} is true or false.`);
  return tick;
}

/** The option ids `input` names: one, or a multi-select's several. */
function choiceValue(property: Property, input: InputValue): PropertyValue {
  const ids = namesOf(property, input)
    .filter((name) => name !== '')
    .map((name) => choiceNamed(property, name)?.id ?? name);
  if (property.type === 'multiSelect') return [...new Set(ids)];
  if (ids.length > 1) throw new PageError(`${property.name} takes one option.`);
  return ids[0] ?? '';
}

/** What `input` becomes in `property`, or null for none; throws why not. */
export function inputValue(
  property: Property,
  input: InputValue,
): PropertyValue | null {
  if (isSetByAriadne(property.type)) {
    throw new PageError(`${property.name} is set by Ariadne.`);
  }
  if (property.type === 'checkbox') return tickOf(property, input) || null;
  if (isBlank(input)) return null;
  let value: PropertyValue;
  if (hasChoices(property.type)) {
    value = choiceValue(property, input);
  } else if (property.type === 'date') {
    value = dateOf(property, input);
  } else if (typeof input === 'number' && property.type === 'number') {
    value = input;
  } else if (Array.isArray(input)) {
    throw new PageError(`${property.name} takes words, not a list.`);
  } else {
    const parsed = parsePropertyText(property, String(input));
    if (parsed.problem !== undefined) throw new PageError(parsed.problem);
    return parsed.value;
  }
  const problem = propertyValueProblem(property, value);
  if (problem) throw new PageError(problem);
  return value;
}
