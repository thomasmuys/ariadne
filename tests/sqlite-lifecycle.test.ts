import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import Database from 'better-sqlite3';
import { expect, test } from 'vitest';

test('a real failing Vitest test retains database/resources and its original assertion', () => {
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
      env: { ...process.env, NO_COLOR: '1' },
    },
  );
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(1);
  const output = result.stdout + result.stderr;
  expect(output).toContain('deliberate fixture failure');
  expect(output).toContain('SQLite failure files retained at');
  expect(output).not.toContain('SQLite fixture or teardown failed');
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
