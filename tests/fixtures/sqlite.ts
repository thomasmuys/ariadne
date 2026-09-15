import { aroundAll, test } from 'vitest';
import {
  createSqliteFixture,
  type SqliteFixture,
} from '../../tooling/sqlite-fixture.ts';

interface PendingFixture {
  fixture: SqliteFixture;
  failed: () => boolean;
}

// Vitest's normal per-file module isolation gives each importing test file its own list.
const pending: PendingFixture[] = [];
aroundAll(async (runSuite) => {
  const errors: unknown[] = [];
  try {
    await runSuite();
  } catch (error) {
    errors.push(error);
  }
  const suiteThrew = errors.length > 0;
  for (const { fixture, failed } of pending.splice(0)) {
    const retain = failed() || suiteThrew;
    try {
      fixture.finish(retain);
    } catch (error) {
      errors.push(error);
      console.error(
        `SQLite teardown failure files retained at ${fixture.root}`,
      );
    }
    if (retain)
      console.error(`SQLite failure files retained at ${fixture.root}`);
  }
  if (errors.length > 0)
    throw new AggregateError(errors, 'SQLite file cleanup failed', {
      cause: errors[0],
    });
});

export const sqliteTest = test.extend<{ sqlite: SqliteFixture }>({
  sqlite: async ({ task }, use) => {
    const fixture = createSqliteFixture();
    const errors: unknown[] = [];
    pending.push({
      fixture,
      failed: () => {
        if (errors.length > 0 || task.result?.state !== 'pass') return true;
        for (let suite = task.suite; suite; suite = suite.suite) {
          if (suite.result?.state === 'fail') return true;
        }
        return task.file.result?.state === 'fail';
      },
    });
    try {
      await use(fixture);
    } catch (error) {
      errors.push(error);
    }
    try {
      fixture.close();
    } catch (error) {
      errors.push(error);
    }
    if (errors.length > 0)
      throw new AggregateError(errors, 'SQLite fixture or teardown failed', {
        cause: errors[0],
      });
  },
});
