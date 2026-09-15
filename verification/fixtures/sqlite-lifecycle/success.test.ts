import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, expect } from 'vitest';
import { sqliteTest } from '../../../tests/fixtures/sqlite.ts';

let root: string;
sqliteTest('a passing file releases its fixtures at worker teardown', ({ sqlite }) => {
  root = sqlite.root;
  sqlite.open().exec('CREATE TABLE successful (id INTEGER)');
  const reportDirectory = process.env.ARIADNE_LIFECYCLE_REPORT_DIRECTORY;
  if (reportDirectory) writeFileSync(join(reportDirectory, 'passed.txt'), sqlite.root);
});
afterAll(() => {
  expect(existsSync(root)).toBe(true);
});
