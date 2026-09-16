import Database from 'better-sqlite3';
import { isAbsolute } from 'node:path';

const applicationId = 0x41524941;
export const sqliteSchemaVersion = 1;
export type SqliteValue = string | number | bigint | Buffer | null;
export interface SqliteReadSession {
  get(sql: string, parameters?: readonly SqliteValue[]): unknown;
  all(sql: string, parameters?: readonly SqliteValue[]): unknown[];
}
export interface SqliteWriteSession extends SqliteReadSession {
  run(sql: string, parameters?: readonly SqliteValue[]): Database.RunResult;
}
export interface StoreStatus {
  readonly schemaVersion: number;
  readonly foreignKeys: true;
}

/** Infrastructure-only SQL boundary. Feature repositories supply static SQL;
 * application/domain code must use their own narrow repository ports. */
export class SqliteStore {
  private readonly database: Database.Database;
  private transactionActive = false;

  constructor(path: string) {
    if (!isAbsolute(path)) throw new Error('Database path must be absolute');
    const database = new Database(path, { timeout: 0 });
    this.database = database;
    try {
      database.pragma('foreign_keys = ON');
      if (database.pragma('foreign_keys', { simple: true }) !== 1)
        throw new Error('SQLite foreign-key enforcement is unavailable');
      database.transaction(() => {
        const version = database.pragma('user_version', { simple: true });
        const owner = database.pragma('application_id', { simple: true });
        const objects = database
          .prepare(
            "SELECT name FROM sqlite_schema WHERE substr(lower(name), 1, 7) <> 'sqlite_'",
          )
          .all();
        if (version === 0 && owner === 0 && objects.length === 0) {
          database.exec(`
            CREATE TABLE ariadne_schema (
              singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
              version INTEGER NOT NULL CHECK (version >= 1)
            ) STRICT;
            INSERT INTO ariadne_schema VALUES (1, ${String(sqliteSchemaVersion)});
            PRAGMA application_id = ${String(applicationId)};
            PRAGMA user_version = ${String(sqliteSchemaVersion)};
          `);
        } else if (owner !== applicationId || version !== sqliteSchemaVersion) {
          throw new Error('The database format is not supported');
        }
        const metadata: unknown = database
          .prepare('SELECT singleton, version FROM ariadne_schema')
          .all();
        if (
          !Array.isArray(metadata) ||
          metadata.length !== 1 ||
          !isMetadata(metadata[0])
        )
          throw new Error('The database schema metadata is invalid');
      })();
    } catch (error) {
      database.close();
      throw error;
    }
  }

  status(): StoreStatus {
    this.assertOpen();
    return { schemaVersion: sqliteSchemaVersion, foreignKeys: true };
  }

  read<T>(operation: (session: SqliteReadSession) => T): T {
    this.assertOpen();
    const scope = this.session(false);
    try {
      const value = operation(scope.access);
      assertSynchronous(value);
      return value;
    } finally {
      scope.release();
    }
  }

  /** All writes in the callback commit together. Throwing rolls back all of them.
   * Async work and nested transactions are rejected; session handles expire. */
  transaction<T>(operation: (session: SqliteWriteSession) => T): T {
    this.assertOpen();
    if (this.transactionActive)
      throw new Error('Nested transactions are not supported');
    this.transactionActive = true;
    const scope = this.session(true);
    try {
      return this.database.transaction(() => {
        const value = operation(scope.access);
        assertSynchronous(value);
        this.assertTransaction();
        return value;
      })();
    } finally {
      scope.release();
      this.transactionActive = false;
    }
  }

  close(): void {
    if (this.transactionActive)
      throw new Error('Cannot close an active transaction');
    if (this.database.open) this.database.close();
  }

  private assertOpen(): void {
    if (!this.database.open)
      throw new Error('The database connection is closed');
  }

  private assertTransaction(): void {
    if (!this.database.inTransaction)
      throw new Error('The database transaction has ended');
  }

  private session(writable: boolean): {
    access: SqliteWriteSession;
    release(): void;
  } {
    let active = true;
    const prepare = (sql: string, write: boolean) => {
      this.assertOpen();
      if (!active) throw new Error('The database session has expired');
      // SQLite can roll back automatically even when the callback catches its error.
      if (writable) this.assertTransaction();
      // No transaction control, PRAGMA, ATTACH, extension loading or arbitrary
      // multi-statement exec capability is handed to a repository.
      if (
        write &&
        (!writable ||
          !/^\s*(?:INSERT|UPDATE|DELETE|REPLACE|CREATE\s+(?:TABLE|INDEX)|ALTER\s+TABLE|DROP\s+(?:TABLE|INDEX))\b/i.test(
            sql,
          ))
      )
        throw new Error('Statement is not a repository write');
      if (!write && !/^\s*(?:SELECT|WITH)\b/i.test(sql))
        throw new Error('Statement is not a repository read');
      const statement = this.database.prepare(sql);
      if (!write && !statement.readonly)
        throw new Error('Read sessions cannot write');
      return statement;
    };
    return {
      access: {
        get: (sql, parameters = []) => prepare(sql, false).get(...parameters),
        all: (sql, parameters = []) => prepare(sql, false).all(...parameters),
        run: (sql, parameters = []) => prepare(sql, true).run(...parameters),
      },
      release() {
        active = false;
      },
    };
  }
}

function isMetadata(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    'singleton' in value &&
    value.singleton === 1 &&
    'version' in value &&
    value.version === sqliteSchemaVersion
  );
}

function assertSynchronous(value: unknown): void {
  if (
    ((typeof value === 'object' && value !== null) ||
      typeof value === 'function') &&
    'then' in value &&
    typeof value.then === 'function'
  )
    throw new Error('Database callbacks must be synchronous');
}
