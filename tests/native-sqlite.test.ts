import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import Database from 'better-sqlite3';
import { afterEach, expect, it } from 'vitest';
import { runNativeProbe } from '../src/service/index.ts';
import {
  parseProbeRows,
  validateDrizzleMethod,
} from '../src/service/infrastructure/drizzle-runtime.ts';

const migrationsDirectory = resolve('fixtures/native-sqlite');
const directories: string[] = [];

it('rejects missing or malformed runtime exports and preserves method ownership', () => {
  for (const invalid of [
    null,
    'module',
    {},
    { drizzle: 1 },
    { drizzle: null },
  ]) {
    expect(() => validateDrizzleMethod(invalid, 'drizzle')).toThrow();
  }
  const owner = {
    result: 'owned result',
    drizzle() {
      return this.result;
    },
  };
  expect(validateDrizzleMethod(owner, 'drizzle')()).toBe('owned result');
});

it('validates unknown ORM results before they enter the typed probe', () => {
  expect(parseProbeRows([{ id: 'row', payload: 'text' }], 1)).toEqual([
    { id: 'row', payload: 'text', note: null },
  ]);
  expect(
    parseProbeRows([{ id: 'row', payload: 'text', note: null }], 2),
  ).toEqual([{ id: 'row', payload: 'text', note: null }]);
  for (const invalid of [
    null,
    {},
    [null],
    [1],
    [{ id: 1, payload: 'text' }],
    [{ id: 'row', payload: false }],
    [{ id: 'row', payload: 'text' }],
    [{ id: 'row', payload: 'text', note: 4 }],
  ]) {
    expect(() => parseProbeRows(invalid, 2)).toThrow();
  }
});

function temporaryDirectory() {
  const directory = mkdtempSync(join(tmpdir(), 'ariadne-native-test-'));
  directories.push(directory);
  return directory;
}

afterEach(() => {
  for (const directory of directories.splice(0)) {
    // Only remove the exact disposable directories this test process created.
    if (!resolve(directory).startsWith(resolve(tmpdir()) + sep)) {
      throw new Error(
        'Refusing to remove a test directory outside the temporary root',
      );
    }
    rmSync(directory, { recursive: true, force: true });
  }
});

it('persists, rolls back pending migrations, and recovers the same retained SQLite file', () => {
  const directory = temporaryDirectory();
  const options = { directory, migrationsDirectory };
  const created = runNativeProbe({ ...options, phase: 'create' });
  expect(created).toMatchObject({
    phase: 'create',
    schemaVersion: 1,
    migrationCount: 1,
    row: {
      id: 'native-feasibility',
      payload: 'retained across processes',
      note: null,
    },
    integrityCheck: 'ok',
    rollbackVerified: false,
    expectedMigrationError: null,
  });
  expect(created.sqliteVersion).toMatch(/^\d+\.\d+\.\d+$/);
  const originalCopy = readFileSync(created.priorFormatPath);
  expect(runNativeProbe({ ...options, phase: 'reopen' }).row).toEqual(
    created.row,
  );
  const failed = runNativeProbe({ ...options, phase: 'fail' });
  expect(failed).toMatchObject({
    databasePath: created.databasePath,
    schemaVersion: 1,
    migrationCount: 1,
    row: created.row,
    integrityCheck: 'ok',
    rollbackVerified: true,
    expectedMigrationError: 'no such table: deliberately_missing_probe_table',
  });
  // The rollback also survives a separately opened handle after the failure call.
  expect(runNativeProbe({ ...options, phase: 'reopen' }).row).toEqual(
    created.row,
  );
  const recovered = runNativeProbe({ ...options, phase: 'recover' });
  expect(recovered).toMatchObject({
    databasePath: created.databasePath,
    schemaVersion: 2,
    migrationCount: 3,
    row: { ...created.row, note: 'additive migration retained the original' },
    integrityCheck: 'ok',
    rollbackVerified: false,
  });
  expect(runNativeProbe({ ...options, phase: 'reopen' }).row).toEqual(
    recovered.row,
  );
  expect(readFileSync(created.priorFormatPath)).toEqual(originalCopy);
  const fixture = new Database(created.priorFormatPath, {
    readonly: true,
    fileMustExist: true,
  });
  try {
    expect(fixture.pragma('user_version', { simple: true })).toBe(1);
    expect(fixture.prepare('SELECT * FROM probe_records').get()).toEqual({
      id: created.row.id,
      payload: created.row.payload,
    });
  } finally {
    fixture.close();
  }
});

it('never overwrites a previously created probe database', () => {
  const options = { directory: temporaryDirectory(), migrationsDirectory };
  const created = runNativeProbe({ ...options, phase: 'create' });
  const before = readFileSync(created.databasePath);
  expect(() => runNativeProbe({ ...options, phase: 'create' })).toThrow(
    'EEXIST',
  );
  expect(readFileSync(created.databasePath)).toEqual(before);
});

it.each(['reopen', 'fail', 'recover'] as const)(
  'refuses %s of a nonexistent database',
  (phase) => {
    const directory = temporaryDirectory();
    expect(() =>
      runNativeProbe({ directory, migrationsDirectory, phase }),
    ).toThrow();
    expect(existsSync(join(directory, 'native-probe.sqlite'))).toBe(false);
  },
);

it('fails missing migration assets before creating a database', () => {
  const directory = temporaryDirectory();
  expect(() =>
    runNativeProbe({
      directory,
      migrationsDirectory: join(directory, 'absent'),
      phase: 'create',
    }),
  ).toThrow();
  expect(existsSync(join(directory, 'native-probe.sqlite'))).toBe(false);
});

it('preserves the v1 database when recovery SQL assets are missing', () => {
  const directory = temporaryDirectory();
  const options = { directory, migrationsDirectory };
  const created = runNativeProbe({ ...options, phase: 'create' });
  expect(() =>
    runNativeProbe({
      directory,
      migrationsDirectory: join(directory, 'absent'),
      phase: 'recover',
    }),
  ).toThrow();
  expect(runNativeProbe({ ...options, phase: 'reopen' }).row).toEqual(
    created.row,
  );
});

it('propagates an unexpected migration error and leaves the database recoverable', () => {
  const directory = temporaryDirectory();
  const alteredMigrations = join(directory, 'migrations');
  cpSync(migrationsDirectory, alteredMigrations, { recursive: true });
  writeFileSync(
    join(alteredMigrations, 'failure/0002_finalize_v2.sql'),
    'INSERT INTO another_missing_table VALUES (1);',
  );
  const options = { directory, migrationsDirectory: alteredMigrations };
  runNativeProbe({ ...options, phase: 'create' });
  expect(() => runNativeProbe({ ...options, phase: 'fail' })).toThrow(
    'another_missing_table',
  );
  expect(runNativeProbe({ ...options, phase: 'reopen' }).schemaVersion).toBe(1);
  expect(runNativeProbe({ ...options, phase: 'recover' }).schemaVersion).toBe(
    2,
  );
});

it('does not accept an expected error unless the intended mutation was reached', () => {
  const directory = temporaryDirectory();
  const alteredMigrations = join(directory, 'migrations');
  cpSync(migrationsDirectory, alteredMigrations, { recursive: true });
  writeFileSync(
    join(alteredMigrations, 'failure/0002_finalize_v2.sql'),
    'INSERT INTO deliberately_missing_probe_table VALUES (1);',
  );
  const options = { directory, migrationsDirectory: alteredMigrations };
  runNativeProbe({ ...options, phase: 'create' });
  expect(() => runNativeProbe({ ...options, phase: 'fail' })).toThrow(
    'did not reach and fail',
  );
  expect(runNativeProbe({ ...options, phase: 'reopen' }).schemaVersion).toBe(1);
});

it('rejects a corrupted retained row and leaves its data untouched', () => {
  const options = { directory: temporaryDirectory(), migrationsDirectory };
  const created = runNativeProbe({ ...options, phase: 'create' });
  const database = new Database(created.databasePath, { fileMustExist: true });
  try {
    database
      .prepare('UPDATE probe_records SET payload = ?')
      .run('unexpected retained data');
  } finally {
    database.close();
  }
  const corruptedFile = readFileSync(created.databasePath);
  expect(() => runNativeProbe({ ...options, phase: 'reopen' })).toThrow(
    'does not match the fixture',
  );
  expect(() => runNativeProbe({ ...options, phase: 'recover' })).toThrow(
    'does not match the fixture',
  );
  expect(readFileSync(created.databasePath)).toEqual(corruptedFile);
});

it('requires a v1 fixture for failure and recovery phases', () => {
  const options = { directory: temporaryDirectory(), migrationsDirectory };
  runNativeProbe({ ...options, phase: 'create' });
  runNativeProbe({ ...options, phase: 'recover' });
  expect(() => runNativeProbe({ ...options, phase: 'fail' })).toThrow(
    'requires the retained v1',
  );
  expect(() => runNativeProbe({ ...options, phase: 'recover' })).toThrow(
    'requires the retained v1',
  );
});
