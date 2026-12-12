import {
  TITLE_FIELD,
  type DatabaseFilter,
  type DateSpan,
  type FilterCondition,
  type FilterOperator,
  type FilterValue,
  type Property,
  type RelativeDay,
} from '@ariadne/contracts';
import { fieldOf, operatorsFor, type Field } from '@ariadne/database';
import { linkChips, personWords } from '../link-names.ts';

/*
 * A view's filter in words (#997): what each operator, relative day and
 * span is called in the Filter menu and its chips, and the condition a new
 * filter on a property starts as.
 */

export const OPERATOR_WORDS: Record<FilterOperator, string> = {
  is: 'is',
  is_not: 'is not',
  contains: 'contains',
  does_not_contain: 'does not contain',
  starts_with: 'starts with',
  ends_with: 'ends with',
  greater_than: 'is more than',
  less_than: 'is less than',
  at_least: 'is at least',
  at_most: 'is at most',
  before: 'is before',
  after: 'is after',
  on_or_before: 'is on or before',
  on_or_after: 'is on or after',
  is_within: 'is within',
  is_empty: 'is empty',
  is_not_empty: 'is not empty',
};

export const RELATIVE_DAY_WORDS: Record<RelativeDay, string> = {
  today: 'Today',
  tomorrow: 'Tomorrow',
  yesterday: 'Yesterday',
  one_week_ago: 'One week ago',
  one_week_from_now: 'One week from now',
  one_month_ago: 'One month ago',
  one_month_from_now: 'One month from now',
};

export const SPAN_WORDS: Record<DateSpan, string> = {
  past_week: 'the past week',
  past_month: 'the past month',
  past_year: 'the past year',
  next_week: 'the next week',
  next_month: 'the next month',
  next_year: 'the next year',
};

export const AUTHOR_WORDS: Record<string, string> = {
  user: 'You',
  ai: 'Assistant',
  agent: 'An agent',
};

/** Whether `operator` compares with nothing (empty, not empty). */
export const takesNoValue = (operator: FilterOperator): boolean =>
  operator === 'is_empty' || operator === 'is_not_empty';

/** An author, person or linked row a filter names, in words. */
function namedValue(field: Field, value: string): string | undefined {
  switch (field.type) {
    case 'createdBy':
    case 'editedBy':
      return AUTHOR_WORDS[value] ?? value;
    case 'person':
      return personWords(value);
    case 'relation':
      return linkChips(field, [value])[0]?.title ?? 'something removed';
    default:
      return undefined;
  }
}

/** What a filter's value reads as, for `field`. */
function filterValueText(field: Field, value: FilterValue | undefined): string {
  if (value === undefined) return '';
  if (typeof value === 'boolean') return value ? 'checked' : 'not checked';
  if (typeof value === 'number') return value.toLocaleString();
  const named = namedValue(field, value);
  if (named !== undefined) return named;
  if (value in RELATIVE_DAY_WORDS) {
    return RELATIVE_DAY_WORDS[value as RelativeDay].toLocaleLowerCase();
  }
  if (value in SPAN_WORDS) return SPAN_WORDS[value as DateSpan];
  if (field.id === TITLE_FIELD) return `“${value}”`;
  const choice = field.options.choices?.find((c) => c.id === value);
  if (choice) return choice.name;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return new Date(`${value}T00:00`).toLocaleDateString(undefined, {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }
  return `“${value}”`;
}

/** A condition in words, as its chip says it: “Minutes is more than 30”. */
export function conditionText(
  properties: readonly Property[],
  { property, operator, value }: FilterCondition,
): string {
  const field = fieldOf(properties, property);
  if (!field) return 'A deleted property';
  const words = `${field.name} ${OPERATOR_WORDS[operator]}`;
  if (takesNoValue(operator) || value === undefined) return words;
  if (typeof value === 'string' && value.trim() === '') return words;
  return `${words} ${filterValueText(field, value)}`;
}

/** A top-level item of `filter` in words, for its chip. */
export function itemText(
  properties: readonly Property[],
  item: DatabaseFilter['items'][number],
): string {
  if (!('conditions' in item)) return conditionText(properties, item);
  const [first, ...rest] = item.conditions;
  if (!first) return 'An empty group';
  if (rest.length === 0) return conditionText(properties, first);
  return `${conditionText(properties, first)} ${item.join} ${rest.length} more`;
}

/** The value a new condition on `field` with `operator` starts with. */
function startValue(
  field: Field,
  operator: FilterOperator,
): FilterValue | undefined {
  if (takesNoValue(operator)) return undefined;
  switch (field.type) {
    case 'checkbox':
      return true;
    case 'date':
    case 'createdTime':
    case 'editedTime':
      return operator === 'is_within' ? 'past_week' : 'today';
    case 'createdBy':
    case 'editedBy':
      return 'user';
    case 'select':
    case 'status':
    case 'multiSelect':
      return field.options.choices?.[0]?.id;
    default:
      return undefined;
  }
}

/**
 * A condition on `field`, keeping `operator` (and its value) if the field
 * takes it, or starting on the field's first operator.
 */
export function conditionOn(
  field: Field,
  operator?: FilterOperator,
  value?: FilterValue,
): FilterCondition {
  const operators = operatorsFor(field.type);
  const kept = operator && operators.includes(operator) ? operator : undefined;
  const chosen = kept ?? operators[0] ?? 'is_not_empty';
  const start = kept && value !== undefined ? value : startValue(field, chosen);
  return start === undefined || takesNoValue(chosen)
    ? { property: field.id, operator: chosen }
    : { property: field.id, operator: chosen, value: start };
}

/**
 * `condition` with `operator`, keeping its value where the new operator
 * compares with the same kind of value (a day for before and after, not
 * for is within).
 */
export function withOperator(
  field: Field,
  condition: FilterCondition,
  operator: FilterOperator,
): FilterCondition {
  const within = (o: FilterOperator) => o === 'is_within';
  const same =
    !takesNoValue(condition.operator) &&
    within(condition.operator) === within(operator);
  return conditionOn(field, operator, same ? condition.value : undefined);
}

/** How many conditions `filter` holds, groups' counted one by one. */
export const conditionCount = (filter: DatabaseFilter): number =>
  filter.items.reduce(
    (count, item) =>
      count + ('conditions' in item ? item.conditions.length : 1),
    0,
  );
