import {
  chosen,
  personName,
  ROW_AUTHOR_NAMES,
  type DatabaseRow,
  type DatabaseSort,
  type LinkWords,
  RowAuthor,
  type Property,
  type PropertyValue,
} from '@ariadne/contracts';
import { fieldOf, valueOf, type Field } from './fields.ts';
import { kindOf, type ValueKind } from './operators.ts';

/*
 * Sorts (#995): the first sort decides, later ones break its ties, and
 * rows still tied keep the database's order. Empty values go last in
 * either direction; an unticked box is not empty, it comes first.
 */

type Key = string | number | undefined;

const collator = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: 'base',
});

/** How a value sorts, by kind: a number or words, undefined if empty. */
const KEYS: Record<
  ValueKind,
  (value: PropertyValue | undefined, field: Field, words?: LinkWords) => Key
> = {
  checkbox: (value) => (value === true ? 1 : 0),
  // By the options' order, as the property lists them.
  choice: choiceKey,
  choices: choiceKey,
  // People by name; a relation by how many it links.
  links: (value, field, words) => {
    if (!Array.isArray(value)) return undefined;
    return field.type === 'person'
      ? value.map((ref) => personName(ref, words?.identities)).join(', ')
      : value.length;
  },
  date: (value) => {
    if (value === undefined) return undefined;
    return typeof value === 'object' && !Array.isArray(value)
      ? value.start
      : String(value);
  },
  author: (value) => {
    const author = RowAuthor.safeParse(value).data;
    return author && ROW_AUTHOR_NAMES[author];
  },
  text: plainKey,
  number: plainKey,
};

function choiceKey(value: PropertyValue | undefined, field: Field): Key {
  const first = chosen(field.options, value)[0];
  const choices = field.options.choices ?? [];
  return first ? choices.indexOf(first) : undefined;
}

function plainKey(value: PropertyValue | undefined): Key {
  return typeof value === 'number' || typeof value === 'string'
    ? value
    : undefined;
}

/** What `row` sorts by for `field`: a number or words, undefined if empty. */
const keyOf = (row: DatabaseRow, field: Field, words?: LinkWords): Key =>
  KEYS[kindOf(field.type)](valueOf(row, field), field, words);

function compareKeys(a: Key, b: Key): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return collator.compare(String(a), String(b));
}

/**
 * `rows` in the order `sorts` give, for a database with `properties`. A
 * sort on a property deleted since is skipped. `words` names identities.
 */
export function sortRows(
  rows: readonly DatabaseRow[],
  properties: readonly Property[],
  sorts: readonly DatabaseSort[],
  words?: LinkWords,
): DatabaseRow[] {
  const used = sorts.flatMap((sort) => {
    const field = fieldOf(properties, sort.property);
    return field
      ? [{ field, sign: sort.direction === 'descending' ? -1 : 1 }]
      : [];
  });
  if (used.length === 0) return [...rows];
  // Each key once per row, not once per comparison.
  const keyed = rows.map((row, at) => ({
    row,
    at,
    keys: used.map(({ field }) => keyOf(row, field, words)),
  }));
  keyed.sort((a, b) => {
    for (const [index, { sign }] of used.entries()) {
      const x = a.keys[index];
      const y = b.keys[index];
      if (x === undefined || y === undefined) {
        if (x !== y) return x === undefined ? 1 : -1;
        continue;
      }
      const order = compareKeys(x, y) * sign;
      if (order !== 0) return order;
    }
    return a.at - b.at;
  });
  return keyed.map(({ row }) => row);
}
