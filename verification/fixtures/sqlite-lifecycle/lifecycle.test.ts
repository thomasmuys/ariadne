import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, aroundEach, describe, expect } from 'vitest';
import { sqliteTest } from '../../../tests/fixtures/sqlite.ts';

sqliteTest('intentional failure preserves actual Vitest diagnostics', ({ sqlite }) => {
  sqlite.open().exec("CREATE TABLE failed_state (body TEXT); INSERT INTO failed_state VALUES ('retained')");
  writeFileSync(join(sqlite.resourcesDirectory, 'original.txt'), 'retained resource');
  console.log(`ARIADNE_FAILED_FIXTURE=${sqlite.root}`);
  expect('deliberate fixture failure').toBe('success');
});

sqliteTest('a passing fixture in a failed file is retained conservatively', ({ sqlite }) => {
  sqlite.open().exec('CREATE TABLE passed_state (id INTEGER)');
  console.log(`ARIADNE_PASSED_FIXTURE=${sqlite.root}`);
  const reportDirectory = process.env.ARIADNE_LIFECYCLE_REPORT_DIRECTORY;
  if (reportDirectory) writeFileSync(join(reportDirectory, 'passing-in-failed-file.txt'), sqlite.root);
});

sqliteTest('onTestFinished failure retains a passing body', ({ sqlite, onTestFinished }) => {
  sqlite.open().exec('CREATE TABLE late_failure (id INTEGER)');
  console.log(`ARIADNE_LATE_FIXTURE=${sqlite.root}`);
  onTestFinished(() => { throw new Error('deliberate onTestFinished failure'); });
});

describe('afterEach failure', () => {
  afterEach(() => { throw new Error('deliberate afterEach failure'); });
  sqliteTest('retains the database', ({ sqlite }) => {
    sqlite.open().exec('CREATE TABLE late_failure (id INTEGER)');
    console.log(`ARIADNE_AFTER_FIXTURE=${sqlite.root}`);
  });
});

describe('aroundEach teardown failure', () => {
  aroundEach(async (runTest) => {
    await runTest();
    throw new Error('deliberate aroundEach failure');
  });
  sqliteTest('retains the database', ({ sqlite }) => {
    sqlite.open().exec('CREATE TABLE late_failure (id INTEGER)');
    console.log(`ARIADNE_AROUND_FIXTURE=${sqlite.root}`);
  });
});

describe('suite afterAll failure', () => {
  afterAll(() => { throw new Error('deliberate afterAll failure'); });
  sqliteTest('retains the database', ({ sqlite }) => {
    sqlite.open().exec('CREATE TABLE late_failure (id INTEGER)');
    const reportDirectory = process.env.ARIADNE_LIFECYCLE_REPORT_DIRECTORY;
    if (reportDirectory) writeFileSync(join(reportDirectory, 'afterAll.txt'), sqlite.root);
  });
});

sqliteTest('a close failure retains state and leaves subsequent cleanup available', ({ sqlite }) => {
  const database = sqlite.open();
  database.exec('CREATE TABLE late_failure (id INTEGER)');
  const close = database.close.bind(database);
  let firstClose = true;
  database.close = () => {
    if (firstClose) {
      firstClose = false;
      throw new Error('deliberate close failure');
    }
    return close();
  };
  const reportDirectory = process.env.ARIADNE_LIFECYCLE_REPORT_DIRECTORY;
  if (reportDirectory) writeFileSync(join(reportDirectory, 'close.txt'), sqlite.root);
});
