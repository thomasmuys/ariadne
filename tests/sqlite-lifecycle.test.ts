import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { expect } from 'vitest';
import { sqliteTest as test } from './fixtures/sqlite.ts';

test('a real failing Vitest test retains database/resources and its original assertion', ({
  sqlite,
}) => {
  const result = spawnSync(
    process.execPath,
    [
      'node_modules/vitest/vitest.mjs',
      'run',
      '--config',
      'verification/fixtures/sqlite-lifecycle/vitest.config.ts',
    ],
    {
      cwd: resolve('.'),
      encoding: 'utf8',
      windowsHide: true,
      timeout: 30_000,
      env: {
        ...process.env,
        NO_COLOR: '1',
        ARIADNE_LIFECYCLE_REPORT_DIRECTORY: sqlite.resourcesDirectory,
      },
    },
  );
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(1);
  const output = result.stdout + result.stderr;
  expect(output).toContain('deliberate fixture failure');
  expect(output).toContain('SQLite failure files retained at');
  for (const phase of ['LATE', 'AFTER', 'AROUND']) {
    const root = new RegExp(`ARIADNE_${phase}_FIXTURE=([^\\r\\n]+)`).exec(
      output,
    )?.[1];
    if (!root) throw new Error(`Missing ${phase} fixture diagnostics`);
    expect(existsSync(join(root, 'failure.json'))).toBe(true);
    const reopened = new Database(join(root, 'integration.sqlite'), {
      readonly: true,
      fileMustExist: true,
    });
    try {
      expect(
        reopened
          .prepare("SELECT name FROM sqlite_schema WHERE name = 'late_failure'")
          .get(),
      ).toEqual({ name: 'late_failure' });
    } finally {
      reopened.close();
    }
  }
  expect(output).toContain('deliberate onTestFinished failure');
  expect(output).toContain('deliberate afterEach failure');
  expect(output).toContain('deliberate aroundEach failure');
  for (const phase of ['afterAll', 'close']) {
    expect(output).toContain(`deliberate ${phase} failure`);
    const root = readFileSync(
      join(sqlite.resourcesDirectory, `${phase}.txt`),
      'utf8',
    );
    expect(existsSync(join(root, 'failure.json'))).toBe(true);
    const reopened = new Database(join(root, 'integration.sqlite'), {
      readonly: true,
      fileMustExist: true,
    });
    try {
      expect(
        reopened
          .prepare("SELECT name FROM sqlite_schema WHERE name = 'late_failure'")
          .get(),
      ).toEqual({ name: 'late_failure' });
    } finally {
      reopened.close();
    }
  }
  const passed = readFileSync(
    join(sqlite.resourcesDirectory, 'passed.txt'),
    'utf8',
  );
  expect(existsSync(passed)).toBe(false);
  const passingInFailedFile = readFileSync(
    join(sqlite.resourcesDirectory, 'passing-in-failed-file.txt'),
    'utf8',
  );
  expect(existsSync(join(passingInFailedFile, 'failure.json'))).toBe(true);
  const aroundAll = readFileSync(
    join(sqlite.resourcesDirectory, 'aroundAll.txt'),
    'utf8',
  );
  expect(output).toContain(
    'independent control review inner aroundAll failure',
  );
  expect(output).not.toContain('fixture disappeared before aroundAll failure');
  expect(existsSync(join(aroundAll, 'failure.json'))).toBe(true);
  expect(readFileSync(join(aroundAll, 'resources/resource.txt'), 'utf8')).toBe(
    'needed after aroundAll failure',
  );
  const aroundDatabase = new Database(join(aroundAll, 'integration.sqlite'), {
    readonly: true,
    fileMustExist: true,
  });
  try {
    expect(
      aroundDatabase.prepare('SELECT * FROM around_all_state').get(),
    ).toEqual({ body: 'needed after aroundAll failure' });
  } finally {
    aroundDatabase.close();
  }
  const path = /ARIADNE_FAILED_FIXTURE=([^\r\n]+)/.exec(output)?.[1];
  expect(path).toBeDefined();
  if (!path) throw new Error('Child did not report its failed fixture');
  console.info(`Retained Vitest failure demonstration: ${path}`);
  expect(existsSync(join(path, 'failure.json'))).toBe(true);
  expect(readFileSync(join(path, 'resources/original.txt'), 'utf8')).toBe(
    'retained resource',
  );
  const database = new Database(join(path, 'integration.sqlite'), {
    readonly: true,
    fileMustExist: true,
  });
  try {
    expect(database.prepare('SELECT * FROM failed_state').get()).toEqual({
      body: 'retained',
    });
  } finally {
    database.close();
  }
}, 35_000);
