import type {
  DatabaseFilter,
  DatabaseRow,
  FilterCondition,
  FilterJoin,
  Property,
  PropertyValue,
} from '@ariadne/contracts';
import { dayNamed, daysOf, isDateSpan, spanDays } from './dates.ts';
import { fieldOf, valueOf, type Field } from './fields.ts';
import { kindOf, operatorsFor } from './operators.ts';

/*
 * Filters (#995). A negation (is not, does not contain) keeps empty rows,
 * as in Notion: an empty row is not the thing it is compared with. Dates
 * compare by the day; a range is on a day it covers, and before or after
 * by its start.
 */

type Test = (row: DatabaseRow) => boolean;

const PASS: Test = () => true;

/** Words as filters compare them: any case. */
const lower = (text: string) => text.trim().toLocaleLowerCase();

function textTest(field: Field, { operator, value }: FilterCondition): Test {
  const given = lower(String(value));
  const own = (row: DatabaseRow) => {
    const found = valueOf(row, field);
    return typeof found === 'string' ? lower(found) : '';
  };
  switch (operator) {
    case 'is':
      return (row) => own(row) === given;
    case 'is_not':
      return (row) => own(row) !== given;
    case 'contains':
      return (row) => own(row).includes(given);
    case 'does_not_contain':
      return (row) => !own(row).includes(given);
    case 'starts_with':
      return (row) => own(row).startsWith(given);
    case 'ends_with':
      return (row) => own(row).endsWith(given);
    default:
      return PASS;
  }
}

const NUMBER_TESTS: Partial<
  Record<FilterCondition['operator'], (own: number, given: number) => boolean>
> = {
  greater_than: (own, given) => own > given,
  less_than: (own, given) => own < given,
  at_least: (own, given) => own >= given,
  at_most: (own, given) => own <= given,
};

function numberTest(field: Field, { operator, value }: FilterCondition): Test {
  const own = (row: DatabaseRow) => valueOf(row, field);
  if (operator === 'is') return (row) => own(row) === value;
  if (operator === 'is_not') return (row) => own(row) !== value;
  const compare = NUMBER_TESTS[operator];
  if (!compare || typeof value !== 'number') return PASS;
  return (row) => {
    const found = own(row);
    return typeof found === 'number' && compare(found, value);
  };
}

function choiceTest(field: Field, { operator, value }: FilterCondition): Test {
  const own = (row: DatabaseRow): PropertyValue | undefined =>
    valueOf(row, field);
  const has = (row: DatabaseRow) => {
    const found = own(row);
    return Array.isArray(found)
      ? found.includes(String(value))
      : found === value;
  };
  switch (operator) {
    case 'is':
    case 'contains':
      return has;
    case 'is_not':
    case 'does_not_contain':
      return (row) => !has(row);
    default:
      return PASS;
  }
}

const DAY_TESTS: Partial<
  Record<
    FilterCondition['operator'],
    (days: [string, string], day: string) => boolean
  >
> = {
  is: ([start, end], day) => start <= day && day <= end,
  before: ([start], day) => start < day,
  after: ([start], day) => start > day,
  on_or_before: ([start], day) => start <= day,
  on_or_after: ([start], day) => start >= day,
};

function dateTest(
  field: Field,
  { operator, value }: FilterCondition,
  now: string,
): Test {
  const days = (row: DatabaseRow) => daysOf(valueOf(row, field));
  if (operator === 'is_within') {
    if (!isDateSpan(value)) return PASS;
    const [from, to] = spanDays(value, now);
    return (row) => {
      const start = days(row)?.[0];
      return start !== undefined && from <= start && start <= to;
    };
  }
  const day = typeof value === 'string' ? dayNamed(value, now) : undefined;
  const compare = DAY_TESTS[operator];
  if (!compare || day === undefined) return PASS;
  return (row) => {
    const own = days(row);
    return own !== undefined && compare(own, day);
  };
}

/** The test one condition puts each row to. */
function conditionTest(
  properties: readonly Property[],
  condition: FilterCondition,
  now: string,
): Test {
  const field = fieldOf(properties, condition.property);
  // A property deleted since the view saved its filter: the rest still apply.
  if (!field || !operatorsFor(field.type).includes(condition.operator)) {
    return PASS;
  }
  const { operator, value } = condition;
  if (operator === 'is_empty') {
    return (row) => valueOf(row, field) === undefined;
  }
  if (operator === 'is_not_empty') {
    return (row) => valueOf(row, field) !== undefined;
  }
  if (value === undefined) return PASS;
  switch (kindOf(field.type)) {
    case 'text':
      return textTest(field, condition);
    case 'number':
      return numberTest(field, condition);
    case 'choice':
    case 'choices':
    case 'links':
    case 'author':
      return choiceTest(field, condition);
    case 'checkbox':
      return (row) => (valueOf(row, field) === true) === value;
    case 'date':
      return dateTest(field, condition, now);
  }
}

function joined(join: FilterJoin, tests: Test[]): Test {
  if (tests.length === 0) return PASS;
  return join === 'and'
    ? (row) => tests.every((test) => test(row))
    : (row) => tests.some((test) => test(row));
}

/**
 * The test `filter` puts each row of a database with `properties` to,
 * with relative days counted from `now`. Conditions it can't apply (a
 * property deleted since) let every row through.
 */
export function filterTest(
  properties: readonly Property[],
  filter: DatabaseFilter,
  now: string,
): Test {
  // An empty group is a group still being built: it keeps no row out.
  const items = filter.items.filter(
    (item) => !('conditions' in item) || item.conditions.length > 0,
  );
  return joined(
    filter.join,
    items.map((item) =>
      'conditions' in item
        ? joined(
            item.join,
            item.conditions.map((c) => conditionTest(properties, c, now)),
          )
        : conditionTest(properties, item, now),
    ),
  );
}
