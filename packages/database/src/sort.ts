import {
  chosen,
  ROW_AUTHOR_NAMES,
  type DatabaseRow,
  type DatabaseSort,
  RowAuthor,
  type Property,
  type PropertyValue,
} from '@ariadne/contracts';
import { fieldOf, valueOf, type Field } from './fields.ts';
import { kindOf } from './operators.ts';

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

/** What a row sorts by for `field`: a number or words, undefined if empty. */
function keyOf(row: DatabaseRow, field: Field): Key {
  const value: PropertyValue | undefined = valueOf(row, field);
  switch (kindOf(field.type)) {
    case 'checkbox':
      return value === true ? 1 : 0;
    case 'choice':
    case 'choices': {
      // By the options' order, as the property lists them.
      const first = chosen(field.options, value)[0];
      const choices = field.options.choices ?? [];
      return first ? choices.indexOf(first) : undefined;
    }
    case 'date':
      if (value === undefined) return undefined;
      return typeof value === 'object' && !Array.isArray(value)
        ? value.start
        : String(value);
    case 'author': {
      const author = RowAuthor.safeParse(value).data;
      return author && ROW_AUTHOR_NAMES[author];
    }
    default:
      return typeof value === 'number' || typeof value === 'string'
        ? value
        : undefined;
  }
}

function compareKeys(a: Key, b: Key): number {
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return collator.compare(String(a), String(b));
}

/**
 * `rows` in the order `sorts` give, for a database with `properties`. A
 * sort on a property deleted since is skipped.
 */
export function sortRows(
  rows: readonly DatabaseRow[],
  properties: readonly Property[],
  sorts: readonly DatabaseSort[],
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
    keys: used.map(({ field }) => keyOf(row, field)),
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
