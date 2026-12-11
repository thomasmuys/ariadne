import { MAX_CHANGED_ROWS, type ListChange } from '@ariadne/contracts';
import type Database from 'better-sqlite3';

/** A table whose writes change rows of the list, and its column naming the row. */
export interface RowSource {
  table: string;
  column: string;
}

/** A table whose writes mean more than rows changed. */
export interface MarkSource {
  table: string;
  /** `whole`: load the whole list again. `trash`: the trash changed. */
  mark: 'whole' | 'trash';
  /** The writes that count; every insert, update and delete if left out. */
  on?: readonly string[];
}

/** The rows a change touched that are in the list now, and those that left it. */
export interface LoadedRows<Row> {
  changed: Row[];
  removed: string[];
}

const ALL_WRITES = ['INSERT', 'UPDATE', 'DELETE'];

/** Marks kept among the ids; no row id starts with `!`. */
const MARK = { whole: '!whole', trash: '!trash' } as const;

/**
 * Tells clients which rows of a list a change touched (epic #651, #703).
 * Temporary triggers note every write to the list's tables in a temporary
 * table, whatever code path made it, in the same transaction; `next` takes
 * them when the change event goes out. Temporary triggers live only in this
 * connection, so no migration is needed and nothing is stored.
 */
export class ListChanges<Row> {
  #version = 0;
  #take: () => string[];
  #load: (ids: readonly string[]) => LoadedRows<Row>;

  constructor(
    sqlite: Database.Database,
    {
      name,
      rows,
      marks = [],
      load,
    }: {
      /** Names the temporary table; a constant, never user input. */
      name: string;
      rows: readonly RowSource[];
      marks?: readonly MarkSource[];
      /** Reads the rows of these ids that are in the list; the rest left it. */
      load: (ids: readonly string[]) => LoadedRows<Row>;
    },
  ) {
    const table = `temp.changed_${name}`;
    sqlite.exec(
      `CREATE TABLE IF NOT EXISTS ${table} (id TEXT PRIMARY KEY) WITHOUT ROWID`,
    );
    const triggers: string[] = [];
    const trigger = (on: string, source: string, body: string) => {
      const id = `changed_${name}_${triggers.length}`;
      triggers.push(
        `CREATE TEMP TRIGGER IF NOT EXISTS ${id} AFTER ${on} ON main.${source} ` +
          `BEGIN ${body} END;`,
      );
    };
    // Not `INSERT OR IGNORE`: an outer statement's own conflict clause
    // (`OR REPLACE`, an upsert) overrides the one inside a trigger.
    const note = (value: string) =>
      `INSERT INTO ${table} (id) SELECT ${value} ` +
      `WHERE NOT EXISTS (SELECT 1 FROM ${table} WHERE id = ${value});`;
    for (const { table: source, column } of rows) {
      trigger('INSERT', source, note(`new.${column}`));
      trigger('UPDATE', source, note(`old.${column}`) + note(`new.${column}`));
      trigger('DELETE', source, note(`old.${column}`));
    }
    for (const { table: source, mark, on = ALL_WRITES } of marks) {
      for (const write of on) trigger(write, source, note(`'${MARK[mark]}'`));
    }
    sqlite.exec(triggers.join('\n'));
    const select = sqlite
      .prepare<[number], string>(`SELECT id FROM ${table} ORDER BY id LIMIT ?`)
      .pluck();
    const clear = sqlite.prepare(`DELETE FROM ${table}`);
    this.#take = () => {
      // Marks sort first; one id more than fits tells a change too big.
      const ids = select.all(MAX_CHANGED_ROWS + 3);
      clear.run();
      return ids;
    };
    this.#load = load;
  }

  /**
   * What the change being sent touched: its version, and its rows unless
   * there were too many or more than rows changed. Call it once per change
   * event, after the change committed.
   */
  next(): ListChange<Row> {
    this.#version += 1;
    const noted = this.#take();
    const trash = noted.includes(MARK.trash);
    const ids = noted.filter((id) => !id.startsWith('!'));
    const version = this.#version;
    if (noted.includes(MARK.whole) || ids.length > MAX_CHANGED_ROWS) {
      return { version, trash };
    }
    const { changed, removed } = this.#load(ids);
    return { version, rows: { changed, removed }, trash };
  }
}
