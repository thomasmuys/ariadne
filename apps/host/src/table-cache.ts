import type Database from 'better-sqlite3';

/**
 * A value read from some tables, kept in memory until any of them changes.
 * Temporary triggers count every insert, update and delete on those
 * tables, whatever code path made it, as `ListChanges` notes rows; reading
 * the count costs a few microseconds, reading a whole table tens of
 * milliseconds. Temporary triggers live only in this connection, so no
 * migration is needed. The value is kept only when read outside a
 * transaction: inside one it may hold writes that are rolled back, and a
 * rollback takes the count back with them.
 */
export class TableCache<T> {
  readonly #sqlite: Database.Database;
  readonly #name: string;
  readonly #tables: readonly string[];
  readonly #read: () => T;
  #count: (() => number) | undefined;
  #kept: { at: number; value: T } | undefined;

  /**
   * Keeps what `read` returns until a table in `main` named in `tables`
   * changes. Table names come from code, never input.
   */
  constructor(
    sqlite: Database.Database,
    tables: readonly string[],
    read: () => T,
  ) {
    this.#sqlite = sqlite;
    this.#name = tables.join('_');
    this.#tables = tables;
    this.#read = read;
  }

  /** The value as the tables hold it now. Treat it as read-only. */
  get(): T {
    if (this.#sqlite.inTransaction) return this.#read();
    const at = this.#counted();
    if (this.#kept?.at === at) return this.#kept.value;
    const value = this.#read();
    this.#kept = { at, value };
    return value;
  }

  /** Writes to the tables so far; makes the triggers on first use. */
  #counted(): number {
    if (!this.#count) {
      const table = `temp.writes_${this.#name}`;
      const triggers = this.#tables.flatMap((source) =>
        ['INSERT', 'UPDATE', 'DELETE'].map(
          (on) =>
            `CREATE TEMP TRIGGER IF NOT EXISTS writes_${this.#name}_${source}_${on.toLowerCase()} ` +
            `AFTER ${on} ON main.${source} BEGIN UPDATE ${table} SET n = n + 1; END;`,
        ),
      );
      this.#sqlite.exec(
        `CREATE TABLE IF NOT EXISTS ${table} (n INTEGER NOT NULL);
         INSERT INTO ${table} (n) SELECT 0 WHERE NOT EXISTS (SELECT 1 FROM ${table});
         ${triggers.join('\n')}`,
      );
      const count = this.#sqlite
        .prepare<[], number>(`SELECT n FROM ${table}`)
        .pluck();
      this.#count = () => count.get() ?? 0;
    }
    return this.#count();
  }
}
