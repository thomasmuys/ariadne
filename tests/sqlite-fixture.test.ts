import {
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { basename, join } from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, expect, test, vi } from 'vitest';
import { createSqliteFixture } from '../tooling/sqlite-fixture.ts';
import { sqliteTest } from './fixtures/sqlite.ts';

test('isolates every database/resource directory and closes handles before deterministic cleanup', () => {
  const first = createSqliteFixture();
  const second = createSqliteFixture();
  try {
    const writer = first.open();
    writer.exec('CREATE TABLE sample (value TEXT)');
    writer.exec("INSERT INTO sample VALUES ('retained')");
    const reader = first.open({ readonly: true });
    expect(() =>
      reader.exec("INSERT INTO sample VALUES ('forbidden')"),
    ).toThrow(Database.SqliteError);
    const other = second.open();
    expect(() => other.prepare('SELECT * FROM sample')).toThrow(
      'no such table',
    );
    writeFileSync(join(first.resourcesDirectory, 'original'), 'first');
    expect(existsSync(join(second.resourcesDirectory, 'original'))).toBe(false);
    first.finish();
    expect(writer.open).toBe(false);
    expect(reader.open).toBe(false);
    expect(existsSync(first.root)).toBe(false);
    expect(other.open).toBe(true);
    expect(() => first.open()).toThrow('finished');
    first.finish();
  } finally {
    first.finish();
    second.finish();
  }
});

test('retains useful failed diagnostics with closed handles and refuses reuse', () => {
  const fixture = createSqliteFixture();
  const database = fixture.open();
  database.exec('CREATE TABLE diagnostic (value TEXT)');
  database.exec("INSERT INTO diagnostic VALUES ('failed state')");
  fixture.finish(true);
  console.info(`Retained synthetic failure demonstration: ${fixture.root}`);
  expect(database.open).toBe(false);
  expect(
    JSON.parse(readFileSync(join(fixture.root, 'failure.json'), 'utf8')),
  ).toMatchObject({ status: 'failed', databasePath: fixture.databasePath });
  expect(() => fixture.open()).toThrow('finished');
  const retained = new Database(fixture.databasePath, {
    readonly: true,
    fileMustExist: true,
  });
  try {
    expect(retained.prepare('SELECT * FROM diagnostic').get()).toEqual({
      value: 'failed state',
    });
  } finally {
    retained.close();
  }
  // Deliberate failure evidence remains in the OS temp directory, just as real failures do.
});

test('refuses missing database files instead of silently creating replacements', () => {
  const fixture = createSqliteFixture();
  try {
    unlinkSync(fixture.databasePath);
    expect(() => fixture.open()).toThrow('unable to open database file');
    expect(existsSync(fixture.databasePath)).toBe(false);
  } finally {
    fixture.finish();
  }
});

test('closes all remaining connections and preserves files when one close fails', () => {
  const fixture = createSqliteFixture();
  const first = fixture.open();
  const second = fixture.open();
  const close = vi.spyOn(first, 'close').mockImplementation(() => {
    throw new Error('injected close failure');
  });
  try {
    expect(() => {
      fixture.finish();
    }).toThrow(AggregateError);
    expect(existsSync(fixture.databasePath)).toBe(true);
    expect(second.open).toBe(false);
  } finally {
    close.mockRestore();
    fixture.finish();
  }
  expect(first.open).toBe(false);
});

test('closes a partially initialized connection and retains both errors if close also fails', () => {
  const fixture = createSqliteFixture();
  const pragma = vi
    .spyOn(Database.prototype, 'pragma')
    .mockImplementation(() => {
      throw new Error('injected initialization failure');
    });
  try {
    expect(() => fixture.open()).toThrow('injected initialization failure');
    const close = vi
      .spyOn(Database.prototype, 'close')
      .mockImplementation(() => {
        throw new Error('injected initialization close failure');
      });
    try {
      expect(() => fixture.open()).toThrow(AggregateError);
      expect(() => {
        fixture.finish();
      }).toThrow(AggregateError);
      expect(existsSync(fixture.databasePath)).toBe(true);
    } finally {
      close.mockRestore();
    }
  } finally {
    pragma.mockRestore();
    fixture.finish();
  }
});

test('refuses cleanup when ownership marker changes and preserves an unrelated fixture', () => {
  const fixture = createSqliteFixture();
  const other = createSqliteFixture();
  const marker = join(fixture.root, '.fixture-owner');
  const original = readFileSync(marker);
  try {
    writeFileSync(marker, 'different owner');
    expect(() => {
      fixture.finish();
    }).toThrow('unowned fixture');
    expect(existsSync(fixture.databasePath)).toBe(true);
    expect(existsSync(other.databasePath)).toBe(true);
  } finally {
    writeFileSync(marker, original);
    fixture.finish();
    other.finish();
  }
});

test('refuses a resource junction without following it or deleting its target', () => {
  const fixture = createSqliteFixture();
  const other = createSqliteFixture();
  const link = join(fixture.resourcesDirectory, 'linked');
  try {
    symlinkSync(
      other.root,
      link,
      process.platform === 'win32' ? 'junction' : 'dir',
    );
    expect(() => {
      fixture.finish();
    }).toThrow('contains a link');
    expect(existsSync(other.databasePath)).toBe(true);
  } finally {
    // Remove only this owned link, never recurse into its target.
    if (process.platform === 'win32') rmSync(link);
    else unlinkSync(link);
    fixture.finish();
    other.finish();
  }
});

test('rejects a replaced fixture root even when its ownership marker was copied', () => {
  const fixture = createSqliteFixture();
  const replacement = createSqliteFixture();
  const originalMarker = readFileSync(join(fixture.root, '.fixture-owner'));
  const replacementMarker = readFileSync(
    join(replacement.root, '.fixture-owner'),
  );
  const moved = join(fixture.root, '..', `${basename(fixture.root)}-moved`);
  renameSync(fixture.root, moved);
  renameSync(replacement.root, fixture.root);
  try {
    writeFileSync(join(fixture.root, '.fixture-owner'), originalMarker);
    expect(() => {
      fixture.finish();
    }).toThrow('unowned fixture');
    expect(existsSync(join(moved, 'integration.sqlite'))).toBe(true);
  } finally {
    writeFileSync(join(fixture.root, '.fixture-owner'), replacementMarker);
    renameSync(fixture.root, replacement.root);
    renameSync(moved, fixture.root);
    fixture.finish();
    replacement.finish();
  }
});

let automaticallyCleaned: string | undefined;
let automaticallyClosed: Database.Database | undefined;
sqliteTest('provides Vitest-scoped fixture teardown', ({ sqlite }) => {
  automaticallyCleaned = sqlite.root;
  automaticallyClosed = sqlite.open();
  automaticallyClosed.exec('CREATE TABLE automatically_closed (id INTEGER)');
});
afterAll(() => {
  expect(automaticallyCleaned).toBeDefined();
  expect(automaticallyClosed?.open).toBe(false);
  // Directory decisions wait for final test outcomes; the child regression verifies removal.
  if (automaticallyCleaned) expect(existsSync(automaticallyCleaned)).toBe(true);
});
