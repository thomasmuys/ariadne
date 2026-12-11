import {
  Calculation,
  FilterJoin,
  FilterOperator,
  FilterValue,
  hasChoices,
  parseNumber,
  MAX_FILTER_ITEMS,
  MAX_SORTS,
  TITLE_FIELD,
  type DatabaseQuery,
  type DatabaseRow,
  type FilterCondition,
  type Property,
} from '@ariadne/contracts';
import {
  calculate,
  calculationsFor,
  fieldOf,
  filterProblem,
} from '@ariadne/database';
import { z } from 'zod';
import { PageError } from '../page-rows.ts';
import { choiceNamed, findProperty, tickFrom } from './row-input.ts';

/*
 * query_database's input (#995): the filter tree, sorts and calculations a
 * view saves, with properties and options named as agents know them. They
 * are turned into ids here and checked by the same rules views use.
 */

const Ref = z.string().max(100);

const Condition = z.object({
  property: Ref,
  operator: FilterOperator,
  value: FilterValue.optional(),
});
type Condition = z.infer<typeof Condition>;

export const QueryShape = {
  filter: z
    .object({
      join: FilterJoin,
      items: z
        .array(
          z.union([
            Condition,
            z.object({
              join: FilterJoin,
              conditions: z.array(Condition).max(MAX_FILTER_ITEMS),
            }),
          ]),
        )
        .max(MAX_FILTER_ITEMS),
    })
    .optional(),
  sorts: z
    .array(
      z.object({
        property: Ref,
        direction: z.enum(['ascending', 'descending']).optional(),
      }),
    )
    .max(MAX_SORTS)
    .optional(),
  search: z.string().max(200).optional(),
  calculate: z
    .array(z.object({ property: Ref, calculation: Calculation }))
    .max(20)
    .optional(),
};

export type QueryInput = {
  [K in keyof typeof QueryShape]?: z.infer<(typeof QueryShape)[K]>;
};

const AUTHORS: Record<string, string> = {
  you: 'user',
  user: 'user',
  assistant: 'ai',
  ai: 'ai',
  agent: 'agent',
  'an agent': 'agent',
};

/** The id of `ref` (a property's name or id, or `title`). */
function propertyId(properties: readonly Property[], ref: string): string {
  return ref.trim().toLocaleLowerCase() === TITLE_FIELD
    ? TITLE_FIELD
    : findProperty(properties, ref).id;
}

/** A number from its words; an ID may come with its prefix, as BK-12. */
function numberValue(property: Property, value: string): FilterValue {
  const words =
    property.type === 'id' ? (/\d+$/.exec(value.trim())?.[0] ?? '') : value;
  return parseNumber(words) ?? value;
}

/**
 * A value as the agent gave it, as the property's filters compare it: an
 * option by its name, a number or tick from words as rows take them.
 * Words that fit none stay as given, for the rules to refuse.
 */
function valueFor(
  property: Property | undefined,
  value: FilterValue,
): FilterValue {
  if (!property || typeof value !== 'string') return value;
  if (hasChoices(property.type)) {
    return choiceNamed(property, value.trim())?.id ?? value;
  }
  switch (property.type) {
    case 'number':
    case 'id':
      return numberValue(property, value);
    case 'checkbox':
      return value.trim() === '' ? value : (tickFrom(value) ?? value);
    case 'createdBy':
    case 'editedBy':
      return AUTHORS[value.trim().toLocaleLowerCase()] ?? value;
    default:
      return value;
  }
}

function condition(
  properties: readonly Property[],
  { property: ref, operator, value }: Condition,
): FilterCondition {
  const property = propertyId(properties, ref);
  const found = properties.find((p) => p.id === property);
  return value === undefined
    ? { property, operator }
    : { property, operator, value: valueFor(found, value) };
}

/**
 * The query `input` asks of a database with `properties`, in ids. Throws
 * what's wrong with it in words: a property it doesn't have, an operator
 * its type doesn't take, an option it doesn't offer.
 */
export function resolveQuery(
  properties: readonly Property[],
  input: QueryInput,
  now: string,
): DatabaseQuery {
  const query: DatabaseQuery = {};
  if (input.filter) {
    query.filter = {
      join: input.filter.join,
      items: input.filter.items.map((item) =>
        'conditions' in item
          ? {
              join: item.join,
              conditions: item.conditions.map((c) => condition(properties, c)),
            }
          : condition(properties, item),
      ),
    };
    const problem = filterProblem(properties, query.filter, now);
    if (problem) throw new PageError(problem);
  }
  if (input.sorts) {
    query.sorts = input.sorts.map((sort) => ({
      property: propertyId(properties, sort.property),
      direction: sort.direction ?? 'ascending',
    }));
  }
  if (input.search) query.search = input.search;
  return query;
}

/** The calculations asked for over `rows`, one per line, in words. */
export function totalsText(
  properties: readonly Property[],
  rows: readonly DatabaseRow[],
  asked: NonNullable<QueryInput['calculate']>,
): string {
  return asked
    .flatMap(({ property: ref, calculation }) => {
      const field = fieldOf(properties, propertyId(properties, ref));
      if (!field) return [];
      const name = calculation.replaceAll('_', ' ');
      if (!calculationsFor(field.type).includes(calculation)) {
        throw new PageError(
          `${field.name} has no ${name}. It has: ${calculationsFor(field.type).join(', ')}.`,
        );
      }
      const { text } = calculate(rows, field, calculation, { locale: 'en-US' });
      return `${field.name} ${name}: ${text || 'none'}`;
    })
    .join('\n');
}
