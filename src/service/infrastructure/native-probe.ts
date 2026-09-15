import {
  closeSync,
  constants,
  copyFileSync,
  mkdirSync,
  openSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import {
  insertProbeRow,
  migrateProbe,
  readProbeMigrations,
  readProbeRows,
} from './drizzle-runtime.ts';

export type NativeProbePhase = 'create' | 'reopen' | 'fail' | 'recover';

export interface NativeProbeOptions {
  directory: string;
  migrationsDirectory: string;
  phase: NativeProbePhase;
}

export interface NativeProbeEvidence {
  phase: NativeProbePhase;
  databasePath: string;
  priorFormatPath: string;
  sqliteVersion: string;
  schemaVersion: 1 | 2;
  migrationCount: number;
  row: { id: string; payload: string; note: string | null };
  integrityCheck: 'ok';
  rollbackVerified: boolean;
  expectedMigrationError: string | null;
}

// Deliberately disposable feasibility data, not Ariadne's domain schema.
const originalRow = {
  id: 'native-feasibility',
  payload: 'retained across processes',
};
const attemptedPayload = 'must roll back';

function version(database: Database.Database): 1 | 2 {
  const value: unknown = database.pragma('user_version', { simple: true });
  if (value !== 1 && value !== 2) {
    throw new Error('The database is not a supported native probe fixture');
  }
  return value;
}

function journal(database: Database.Database) {
  return database
    .prepare<[], { hash: string; created_at: number }>(
      'SELECT hash, created_at FROM __drizzle_migrations ORDER BY created_at',
    )
    .all();
}

function snapshot(database: Database.Database) {
  return {
    version: version(database),
    rows: readProbeRows(database, 1),
    schema: database
      .prepare<[], { name: string; sql: string | null }>(
        'SELECT name, sql FROM sqlite_schema ORDER BY name',
      )
      .all(),
    journal: journal(database),
  };
}

function checkRow(database: Database.Database, schemaVersion: 1 | 2) {
  const rows = readProbeRows(database, schemaVersion);
  const row = rows[0];
  if (
    rows.length !== 1 ||
    row?.id !== originalRow.id ||
    row.payload !== originalRow.payload ||
    row.note !==
      (schemaVersion === 1 ? null : 'additive migration retained the original')
  ) {
    throw new Error('The retained native probe row does not match the fixture');
  }
  return row;
}

function inspect(database: Database.Database) {
  const schemaVersion = version(database);
  const migrationCount = journal(database).length;
  if (migrationCount !== (schemaVersion === 1 ? 1 : 3)) {
    throw new Error(
      'The native probe migration journal does not match its schema version',
    );
  }
  const integrity: unknown = database.pragma('integrity_check', {
    simple: true,
  });
  if (integrity !== 'ok') throw new Error('SQLite integrity check failed');
  const sqliteVersion = database
    .prepare<[], { version: string }>('SELECT sqlite_version() AS version')
    .get()?.version;
  if (!sqliteVersion) throw new Error('SQLite did not report its version');
  return {
    sqliteVersion,
    schemaVersion,
    migrationCount,
    row: checkRow(database, schemaVersion),
    integrityCheck: 'ok' as const,
  };
}

function proveRollback(
  database: Database.Database,
  migrationsFolder: string,
): string {
  if (version(database) !== 1)
    throw new Error('Failure probe requires the retained v1 fixture');
  inspect(database);
  const before = snapshot(database);
  const observation = { mutationReached: false };
  database.function(
    'probe_attempt',
    (payload: unknown, migrationCount: unknown) => {
      // Called after the mutation and the preceding pending migration's journal insert.
      observation.mutationReached =
        payload === attemptedPayload && migrationCount === 2;
      return 1;
    },
  );
  let expectedError: string | null = null;
  try {
    migrateProbe(database, migrationsFolder);
  } catch (error) {
    const cause =
      error instanceof Error && error.cause !== undefined ? error.cause : error;
    if (
      !(cause instanceof Database.SqliteError) ||
      cause.code !== 'SQLITE_ERROR' ||
      cause.message !== 'no such table: deliberately_missing_probe_table'
    ) {
      throw error;
    }
    expectedError = cause.message;
  }
  if (!expectedError || !observation.mutationReached) {
    throw new Error(
      'The migration did not reach and fail after the intended mutation',
    );
  }
  if (JSON.stringify(snapshot(database)) !== JSON.stringify(before)) {
    throw new Error(
      'Failed migration changed the retained schema, row, version, or journal',
    );
  }
  return expectedError;
}

/** Internal, synchronous disposable probe. No SQL or database access is exposed to the renderer. */
export function runNativeProbe(
  options: NativeProbeOptions,
): NativeProbeEvidence {
  const { phase } = options;
  const directory = resolve(options.directory);
  const databasePath = join(directory, 'native-probe.sqlite');
  const priorFormatPath = join(directory, 'prior-format-v1.sqlite');
  const fixture =
    phase === 'fail'
      ? 'failure'
      : phase === 'recover'
        ? 'recovery'
        : 'baseline';
  const migrationsFolder = join(resolve(options.migrationsDirectory), fixture);
  // Missing or unreadable migration assets fail before creating or changing any database.
  readProbeMigrations(migrationsFolder);
  if (phase === 'create') {
    mkdirSync(directory, { recursive: true });
    closeSync(openSync(databasePath, 'wx'));
  }
  let expectedMigrationError: string | null = null;
  const database = new Database(databasePath, { fileMustExist: true });
  try {
    if (phase === 'create') {
      migrateProbe(database, migrationsFolder);
      insertProbeRow(database, originalRow);
    } else if (phase === 'fail') {
      expectedMigrationError = proveRollback(database, migrationsFolder);
    } else if (phase === 'recover') {
      if (version(database) !== 1)
        throw new Error('Recovery requires the retained v1 fixture');
      inspect(database);
      migrateProbe(database, migrationsFolder);
    }
    inspect(database);
  } finally {
    database.close();
  }
  if (phase === 'create') {
    copyFileSync(databasePath, priorFormatPath, constants.COPYFILE_EXCL);
  }
  // Every phase verifies the closed file through a fresh read-only connection.
  const reopened = new Database(databasePath, {
    fileMustExist: true,
    readonly: true,
  });
  try {
    return {
      phase,
      databasePath,
      priorFormatPath,
      ...inspect(reopened),
      rollbackVerified: expectedMigrationError !== null,
      expectedMigrationError,
    };
  } finally {
    reopened.close();
  }
}
