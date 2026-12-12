import {
  propertyValueText,
  type LinkWords,
  type DatabaseQuery,
  type DatabaseRow,
  type Property,
} from '@ariadne/contracts';
import { today } from './dates.ts';
import { filterTest } from './filter.ts';
import { sortRows } from './sort.ts';

/**
 * Where a database's rows come from: a page database's subpages, or later
 * a project's tasks (#915). Rows come in the database's own order.
 */
export interface RowSource {
  readonly properties: readonly Property[];
  readonly rows: readonly DatabaseRow[];
}

export interface QueryOptions {
  /** The local day relative days count from; today when left out. */
  now?: string | undefined;
  /** Linked titles and identities' names, so search and sort read names. */
  words?: LinkWords | undefined;
}

/** Most words a search looks for; more add nothing a person would type. */
const MAX_SEARCH_WORDS = 20;

/** Whether `row` has every word of `words` in its title or values. */
function searchTest(
  properties: readonly Property[],
  search: string,
  names: LinkWords | undefined,
): ((row: DatabaseRow) => boolean) | undefined {
  const words = search
    .toLocaleLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, MAX_SEARCH_WORDS);
  if (words.length === 0) return undefined;
  return (row) => {
    const text = [
      row.title,
      ...properties.map((p) => {
        const value = row.values[p.id];
        // A number is found as written (1,200) and as typed (1200).
        const plain = typeof value === 'number' ? ` ${value}` : '';
        return propertyValueText(p, value, names) + plain;
      }),
    ]
      .join('\n')
      .toLocaleLowerCase();
    return words.every((word) => text.includes(word));
  };
}

/**
 * The rows of `source` that `query` keeps, in its order: those passing its
 * filter and holding every word of its search, sorted by its sorts, ties
 * in the database's order.
 */
export function queryRows(
  source: RowSource,
  query: DatabaseQuery,
  { now = today(), words }: QueryOptions = {},
): DatabaseRow[] {
  const { properties } = source;
  const passes = query.filter && filterTest(properties, query.filter, now);
  const found = searchTest(properties, query.search ?? '', words);
  const kept = source.rows.filter(
    (row) => (!passes || passes(row)) && (!found || found(row)),
  );
  return sortRows(kept, properties, query.sorts ?? [], words);
}
