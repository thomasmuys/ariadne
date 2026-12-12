import {
  isSetByAriadne,
  PROPERTY_TYPE_NAMES,
  RowAuthor,
  type DatabaseFilter,
  type FilterCondition,
  type FilterOperator,
  type Property,
  type PropertyType,
} from '@ariadne/contracts';
import { dayNamed, isDateSpan } from './dates.ts';
import { fieldOf, type Field } from './fields.ts';

/** How a type's values compare: the same rules for every type of a kind. */
export type ValueKind =
  | 'text'
  | 'number'
  | 'choice'
  | 'choices'
  | 'links'
  | 'checkbox'
  | 'date'
  | 'author';

const KINDS: Record<PropertyType, ValueKind> = {
  text: 'text',
  url: 'text',
  email: 'text',
  phone: 'text',
  number: 'number',
  id: 'number',
  select: 'choice',
  status: 'choice',
  multiSelect: 'choices',
  relation: 'links',
  person: 'links',
  // Read as what it comes to (`asRead`); words until that is known.
  rollup: 'text',
  formula: 'text',
  checkbox: 'checkbox',
  date: 'date',
  createdTime: 'date',
  editedTime: 'date',
  createdBy: 'author',
  editedBy: 'author',
};

export const kindOf = (type: PropertyType): ValueKind => KINDS[type];

const EMPTIES: FilterOperator[] = ['is_empty', 'is_not_empty'];

const OPERATORS: Record<ValueKind, readonly FilterOperator[]> = {
  text: [
    'is',
    'is_not',
    'contains',
    'does_not_contain',
    'starts_with',
    'ends_with',
    ...EMPTIES,
  ],
  number: [
    'is',
    'is_not',
    'greater_than',
    'less_than',
    'at_least',
    'at_most',
    ...EMPTIES,
  ],
  choice: ['is', 'is_not', ...EMPTIES],
  choices: ['contains', 'does_not_contain', ...EMPTIES],
  links: ['contains', 'does_not_contain', ...EMPTIES],
  checkbox: ['is'],
  date: [
    'is',
    'before',
    'after',
    'on_or_before',
    'on_or_after',
    'is_within',
    ...EMPTIES,
  ],
  author: ['is', 'is_not'],
};

/**
 * The operators a filter on a `type` can use. Ariadne's own types always
 * hold a value, so they have no empty or not empty.
 */
export function operatorsFor(type: PropertyType): readonly FilterOperator[] {
  const all = OPERATORS[kindOf(type)];
  return isSetByAriadne(type)
    ? all.filter((operator) => !EMPTIES.includes(operator))
    : all;
}

type ValueCheck = (
  field: Field,
  condition: FilterCondition,
  now: string,
) => string | undefined;

function dateProblem(
  { name }: Field,
  { operator, value }: FilterCondition,
  now: string,
): string | undefined {
  if (operator === 'is_within') {
    return isDateSpan(value)
      ? undefined
      : `${name} is within the past or next week, month or year.`;
  }
  return typeof value === 'string' && dayNamed(value, now) !== undefined
    ? undefined
    : `${name} compares with a day like 2026-12-31, or today.`;
}

const choiceProblem: ValueCheck = ({ name, options }, { value }) =>
  (options.choices ?? []).some((c) => c.id === value)
    ? undefined
    : `${name} has no such option.`;

/** Why a condition's value can't be what each kind compares with, if it can't. */
const VALUE_CHECKS: Record<ValueKind, ValueCheck> = {
  text: ({ name }, { value }) =>
    typeof value === 'string' && value.trim() !== ''
      ? undefined
      : `Give words to compare ${name} with.`,
  number: ({ name }, { value }) =>
    typeof value === 'number' && Number.isFinite(value)
      ? undefined
      : `${name} compares with a number.`,
  choice: choiceProblem,
  choices: choiceProblem,
  // A row's, task's or page's id, or a person.
  links: ({ name }, { value }) =>
    typeof value === 'string' && value.trim() !== ''
      ? undefined
      : `${name} compares with what it links: an id, or a person.`,
  checkbox: ({ name }, { value }) =>
    typeof value === 'boolean'
      ? undefined
      : `${name} is ticked or not: compare it with true or false.`,
  date: dateProblem,
  author: ({ name }, { value }) =>
    RowAuthor.safeParse(value).success
      ? undefined
      : `${name} is user, ai or agent.`,
};

/** Why `condition` can't filter rows of a database with `properties`. */
function conditionProblem(
  properties: readonly Property[],
  condition: FilterCondition,
  now: string,
): string | undefined {
  const field = fieldOf(properties, condition.property);
  if (!field) return `This database has no property ${condition.property}.`;
  const { operator } = condition;
  if (!operatorsFor(field.type).includes(operator)) {
    const type = PROPERTY_TYPE_NAMES[field.type];
    return `${field.name} (${type}) can't be filtered with ${operator}.`;
  }
  if (EMPTIES.includes(operator)) return undefined;
  return VALUE_CHECKS[kindOf(field.type)](field, condition, now);
}

/**
 * Why `filter` can't apply to a database with `properties`, or undefined
 * when it can: the first property it doesn't have, operator its type
 * doesn't take or value missing or of the wrong kind.
 */
export function filterProblem(
  properties: readonly Property[],
  filter: DatabaseFilter,
  now: string,
): string | undefined {
  for (const item of filter.items) {
    const conditions = 'conditions' in item ? item.conditions : [item];
    for (const condition of conditions) {
      const problem = conditionProblem(properties, condition, now);
      if (problem) return problem;
    }
  }
  return undefined;
}
