import type {
  DatabaseRow,
  DatabaseViewSettings,
  Property,
} from '@ariadne/contracts';
import { queryRows } from '@ariadne/database';

/*
 * The rows a database view shows (#997): those its filter and the search
 * keep, in its sorts' order, as the host's engine has it. Rows the user
 * just changed or added (`pinned`) stay too, in their sorted place, so a
 * row never vanishes while it is being worked on.
 */

export interface ShownRowsInput {
  properties: readonly Property[];
  /** Every row, in the database's order. */
  rows: readonly DatabaseRow[];
  settings: Pick<DatabaseViewSettings, 'filter' | 'sorts'>;
  search: string;
  pinned: ReadonlySet<string>;
}

export function shownRows({
  properties,
  rows,
  settings,
  search,
  pinned,
}: ShownRowsInput): DatabaseRow[] {
  const { filter, sorts } = settings;
  const narrows = filter.items.length > 0 || search.trim() !== '';
  if (!narrows && sorts.length === 0) return [...rows];
  const source = { properties, rows };
  if (!narrows || pinned.size === 0) {
    return queryRows(source, { filter, sorts, search });
  }
  const kept = new Set(
    queryRows(source, { filter, search }).map((row) => row.id),
  );
  const shown = rows.filter((row) => kept.has(row.id) || pinned.has(row.id));
  return queryRows({ properties, rows: shown }, { sorts });
}
