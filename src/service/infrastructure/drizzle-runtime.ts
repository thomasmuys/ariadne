import { createRequire } from 'node:module';
import type Database from 'better-sqlite3';

// Drizzle 0.45.2's declarations do not pass this repository's strict compiler.
// This bounded feasibility adapter validates runtime results; it does not claim
// to validate upstream generic inference or offer a reusable ORM interface.
const require = createRequire(import.meta.url);
const driver: unknown = require('drizzle-orm/better-sqlite3');
const migration: unknown = require('drizzle-orm/better-sqlite3/migrator');
const migrationFiles: unknown = require('drizzle-orm/migrator');
const sqlite: unknown = require('drizzle-orm/sqlite-core');

export interface ProbeRow {
  id: string;
  payload: string;
  note: string | null;
}

function object(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object') {
    throw new Error('Drizzle returned an invalid runtime object');
  }
  return value as Record<string, unknown>;
}

export function validateDrizzleMethod(
  owner: unknown,
  name: string,
): (...values: unknown[]) => unknown {
  const method = object(owner)[name];
  if (typeof method !== 'function') {
    throw new Error(`Drizzle runtime method ${name} is unavailable`);
  }
  // This assertion only permits invoking an observed function with unknown
  // input/output; returned records are validated before entering typed code.
  const callable = method as (...values: unknown[]) => unknown;
  return callable.bind(owner);
}

function invoke(owner: unknown, name: string, ...args: unknown[]): unknown {
  return validateDrizzleMethod(owner, name)(...args);
}

function table(schemaVersion: 1 | 2): unknown {
  const columns: Record<string, unknown> = {
    id: invoke(invoke(sqlite, 'text', 'id'), 'primaryKey'),
    payload: invoke(invoke(sqlite, 'text', 'payload'), 'notNull'),
  };
  if (schemaVersion === 2) columns.note = invoke(sqlite, 'text', 'note');
  return invoke(sqlite, 'sqliteTable', 'probe_records', columns);
}

/** Validate the only row shape used by this probe at the third-party boundary. */
export function parseProbeRows(
  value: unknown,
  schemaVersion: 1 | 2,
): ProbeRow[] {
  if (!Array.isArray(value))
    throw new Error('Drizzle returned invalid probe rows');
  return value.map((entry: unknown) => {
    const row = object(entry);
    const note = schemaVersion === 1 ? null : row.note;
    if (
      typeof row.id !== 'string' ||
      typeof row.payload !== 'string' ||
      (note !== null && typeof note !== 'string')
    ) {
      throw new Error('Drizzle returned an invalid probe row');
    }
    return { id: row.id, payload: row.payload, note };
  });
}

export function readProbeRows(
  database: Database.Database,
  schemaVersion: 1 | 2,
): ProbeRow[] {
  const db = invoke(driver, 'drizzle', database);
  const query = invoke(invoke(db, 'select'), 'from', table(schemaVersion));
  return parseProbeRows(invoke(query, 'all'), schemaVersion);
}

export function insertProbeRow(
  database: Database.Database,
  row: Omit<ProbeRow, 'note'>,
): void {
  const db = invoke(driver, 'drizzle', database);
  const query = invoke(invoke(db, 'insert', table(1)), 'values', row);
  invoke(query, 'run');
}

export function readProbeMigrations(migrationsFolder: string): void {
  invoke(migrationFiles, 'readMigrationFiles', { migrationsFolder });
}

export function migrateProbe(
  database: Database.Database,
  migrationsFolder: string,
): void {
  invoke(migration, 'migrate', invoke(driver, 'drizzle', database), {
    migrationsFolder,
  });
}
