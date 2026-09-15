import { test } from 'vitest';
import {
  createSqliteFixture,
  type SqliteFixture,
} from '../../tooling/sqlite-fixture.ts';

export const sqliteTest = test.extend<{ sqlite: SqliteFixture }>({
  sqlite: async ({ task }, use) => {
    const fixture = createSqliteFixture();
    const errors: unknown[] = [];
    try {
      await use(fixture);
    } catch (error) {
      errors.push(error);
    }
    const failed = task.result?.state === 'fail' || errors.length > 0;
    try {
      fixture.finish(failed);
    } catch (error) {
      errors.push(error);
    }
    if (failed || errors.length > 0)
      console.error(`SQLite failure files retained at ${fixture.root}`);
    if (errors.length > 0)
      throw new AggregateError(errors, 'SQLite fixture or teardown failed');
  },
});
