import { test } from 'vitest';
import {
  createSqliteFixture,
  type SqliteFixture,
} from '../../tooling/sqlite-fixture.ts';

interface PendingFixture {
  fixture: SqliteFixture;
  failed: () => boolean;
}

export const sqliteTest = test.extend<{
  sqlite: SqliteFixture;
  sqlitePending: PendingFixture[];
  sqliteLifetime: PendingFixture[];
}>({
  // Separate concrete storage from its teardown so the lifetime fixture has an explicit dependency.
  sqlitePending: [[], { scope: 'worker' }],
  sqliteLifetime: [
    async ({ sqlitePending }, use) => {
      const errors: unknown[] = [];
      const notices: string[] = [];
      try {
        await use(sqlitePending);
      } catch (error) {
        errors.push(error);
      }
      const scopeThrew = errors.length > 0;
      for (const { fixture, failed } of sqlitePending.splice(0)) {
        const retain = failed() || scopeThrew;
        try {
          fixture.finish(retain);
        } catch (error) {
          errors.push(error);
          notices.push(
            `SQLite teardown failure files retained at ${fixture.root}`,
          );
        }
        if (retain)
          notices.push(`SQLite failure files retained at ${fixture.root}`);
      }
      // Vitest's per-test console transport has ended by worker teardown; flush the native stream.
      if (notices.length > 0) {
        try {
          await new Promise<void>((resolve, reject) => {
            process.stderr.write(notices.join('\n') + '\n', (error) => {
              if (error) reject(error);
              else resolve();
            });
          });
        } catch (error) {
          errors.push(error);
        }
      }
      if (errors.length > 0)
        throw new AggregateError(errors, 'SQLite worker cleanup failed', {
          cause: errors[0],
        });
    },
    { scope: 'worker' },
  ],
  sqlite: async ({ task, sqliteLifetime }, use) => {
    const fixture = createSqliteFixture();
    const errors: unknown[] = [];
    sqliteLifetime.push({
      fixture,
      failed: () => {
        if (errors.length > 0 || task.result?.state !== 'pass') return true;
        for (let suite = task.suite; suite; suite = suite.suite) {
          if (suite.result?.state !== 'pass') return true;
        }
        return task.file.result?.state !== 'pass';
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
