import type {
  DatabaseRow,
  DatabaseViewSettings,
  Property,
} from '@ariadne/contracts';
import { queryRows } from '@ariadne/database';
import { chipWords } from '../link-names.ts';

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
  const options = { words: chipWords() };
  if (!narrows || pinned.size === 0) {
    return queryRows(source, { filter, sorts, search }, options);
  }
  const kept = new Set(
    queryRows(source, { filter, search }, options).map((row) => row.id),
  );
  const shown = rows.filter((row) => kept.has(row.id) || pinned.has(row.id));
  return queryRows({ properties, rows: shown }, { sorts }, options);
}

/**
 * Rows changed or added here since the view's filter, sorts or search
 * last changed: they stay in sight, so nothing vanishes under the user.
 */
export class PinnedRows {
  #ids = new Set<string>();
  #for = '';

  pin(id: string): void {
    this.#ids.add(id);
  }

  clear(): void {
    this.#ids.clear();
  }

  /** `shownRows` for view `viewId`, unpinning all when it narrows anew. */
  shown(viewId: string, input: Omit<ShownRowsInput, 'pinned'>): DatabaseRow[] {
    const { settings, search } = input;
    const key = JSON.stringify([
      viewId,
      settings.filter,
      settings.sorts,
      search,
    ]);
    // A new filter, sort or search shows every row as it says.
    if (key !== this.#for) {
      this.#for = key;
      this.#ids.clear();
    }
    return shownRows({ ...input, pinned: this.#ids });
  }
}
