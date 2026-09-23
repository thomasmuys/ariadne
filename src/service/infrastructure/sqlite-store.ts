import Database from 'better-sqlite3';
import { realpathSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';

import {
  prepareSqliteSchema,
  sqliteSchemaVersion,
} from './sqlite-migrations.ts';
export { sqliteSchemaVersion } from './sqlite-migrations.ts';
export type SqliteValue = string | number | bigint | Buffer | null;
export interface SqliteReadSession {
  get(sql: string, parameters?: readonly SqliteValue[]): unknown;
  all(sql: string, parameters?: readonly SqliteValue[]): unknown[];
}
declare const sqliteSnapshotSession: unique symbol;
export interface SqliteSnapshotSession extends SqliteReadSession {
  readonly [sqliteSnapshotSession]: true;
}
export interface SqliteWriteSession extends SqliteReadSession {
  run(sql: string, parameters?: readonly SqliteValue[]): Database.RunResult;
}
export const sqliteBusyTimeoutMs = 250;
export const sqliteWriteQueueLimit = 8;
export interface CheckpointResult {
  readonly busy: number;
  readonly log: number;
  readonly checkpointed: number;
}
interface PendingWrite {
  run(): void;
  reject(error: Error): void;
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
  private readonly waiting: PendingWrite[] = [];

  constructor(path: string) {
    if (!isAbsolute(path)) throw new Error('Database path must be absolute');
    // Resolve parent junctions before opening. UNC/network profiles cannot provide
    // WAL's same-host shared-memory guarantee. Mapped/cloud drives are unsupported.
    if (/^[\\/]{2}/.test(path) || /^[\\/]{2}/.test(realpathSync(dirname(path))))
      throw new Error('The database requires supported local storage');
    const database = new Database(path, { timeout: sqliteBusyTimeoutMs });
    this.database = database;
    try {
      database.pragma('foreign_keys = ON');
      if (database.pragma('foreign_keys', { simple: true }) !== 1)
        throw new Error('SQLite foreign-key enforcement is unavailable');
      // Validation and the protected pre-upgrade snapshot precede journal changes.
      prepareSqliteSchema(database, path);
      if (database.pragma('journal_mode = WAL', { simple: true }) !== 'wal')
        throw new Error('SQLite WAL is unavailable on this storage');
      database.pragma('synchronous = FULL');
      database.pragma('wal_autocheckpoint = 1000');
      if (
        database.pragma('synchronous', { simple: true }) !== 2 ||
        database.pragma('wal_autocheckpoint', { simple: true }) !== 1000
      )
        throw new Error('SQLite durability configuration is unavailable');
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

  /** Holds one deferred SQLite read snapshot across multiple paginated SELECTs.
   * A competing WAL writer may commit, but this callback keeps its first view. */
  readSnapshot<T>(operation: (session: SqliteSnapshotSession) => T): T {
    this.assertOpen();
    if (this.database.inTransaction)
      throw new Error('Nested transactions are not supported');
    return this.database
      .transaction(() => {
        const scope = this.session(false);
        try {
          // Only this method can issue the branded handle while the read
          // transaction is active; session() also serves write transactions.
          const value = operation(
            scope.access as unknown as SqliteSnapshotSession,
          );
          assertSynchronous(value);
          return value;
        } finally {
          scope.release();
        }
      })
      .deferred();
  }

  /** All writes in the callback commit together. Throwing rolls back all of them.
   * Async work and nested transactions are rejected; session handles expire. */
  transaction<T>(operation: (session: SqliteWriteSession) => T): T {
    this.assertOpen();
    if (this.transactionActive || this.database.inTransaction)
      throw new Error('Nested transactions are not supported');
    if (this.waiting.length > 0)
      throw new Error('Writes must not bypass the pending write queue');
    return this.executeTransaction(operation);
  }

  private executeTransaction<T>(
    operation: (session: SqliteWriteSession) => T,
  ): T {
    this.transactionActive = true;
    const scope = this.session(true);
    try {
      return this.database
        .transaction(() => {
          const value = operation(scope.access);
          assertSynchronous(value);
          this.assertTransaction();
          return value;
        })
        .immediate();
    } finally {
      scope.release();
      this.transactionActive = false;
    }
  }

  /** FIFO admission, bounded waiting, and exactly one callback invocation.
   * SQLite waits only for the writer reservation; callbacks are never replayed. */
  write<T>(operation: (session: SqliteWriteSession) => T): Promise<T> {
    try {
      this.assertOpen();
      if (this.transactionActive || this.database.inTransaction)
        throw new Error('Nested transactions are not supported');
      if (this.waiting.length >= sqliteWriteQueueLimit)
        throw new Error('The database write queue is full');
    } catch (error) {
      return Promise.reject(writeFailure(error));
    }
    return new Promise<T>((resolve, reject) => {
      this.waiting.push({
        run: () => {
          try {
            resolve(this.executeTransaction(operation));
          } catch (error) {
            reject(writeFailure(error));
          }
        },
        reject,
      });
      if (this.waiting.length === 1)
        queueMicrotask(() => {
          this.pump();
        });
    });
  }

  private pump(): void {
    const pending = this.waiting.shift();
    if (!pending) return;
    pending.run();
    if (this.waiting.length > 0)
      queueMicrotask(() => {
        this.pump();
      });
  }

  /** Passive checkpoints never wait for readers. Truncation has the bounded busy
   * timeout and can report busy; retained WAL remains part of the database. */
  checkpoint(mode: 'PASSIVE' | 'TRUNCATE' = 'PASSIVE'): CheckpointResult {
    this.assertOpen();
    if (this.transactionActive || this.database.inTransaction)
      throw new Error('Cannot checkpoint an active transaction');
    const rows = this.database.pragma(`wal_checkpoint(${mode})`);
    const result: unknown = Array.isArray(rows) ? rows[0] : undefined;
    if (
      typeof result !== 'object' ||
      result === null ||
      !('busy' in result) ||
      typeof result.busy !== 'number' ||
      !('log' in result) ||
      typeof result.log !== 'number' ||
      !('checkpointed' in result) ||
      typeof result.checkpointed !== 'number'
    )
      throw new Error('SQLite returned an invalid checkpoint result');
    return {
      busy: result.busy,
      log: result.log,
      checkpointed: result.checkpointed,
    };
  }

  close(): CheckpointResult | undefined {
    if (this.transactionActive || this.database.inTransaction)
      throw new Error('Cannot close an active transaction');
    if (!this.database.open) return;
    for (const pending of this.waiting.splice(0))
      pending.reject(new Error('The database is shutting down'));
    try {
      return this.checkpoint('TRUNCATE');
    } finally {
      this.database.close();
    }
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

function assertSynchronous(value: unknown): void {
  if (
    ((typeof value === 'object' && value !== null) ||
      typeof value === 'function') &&
    'then' in value &&
    typeof value.then === 'function'
  )
    throw new Error('Database callbacks must be synchronous');
}

function writeFailure(error: unknown): Error {
  return error instanceof Error
    ? error
    : new Error('Database write failed', { cause: error });
}
