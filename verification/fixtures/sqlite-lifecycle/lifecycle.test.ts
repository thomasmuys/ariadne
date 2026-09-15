import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect } from 'vitest';
import { sqliteTest } from '../../../tests/fixtures/sqlite.ts';

sqliteTest('intentional failure preserves actual Vitest diagnostics', ({ sqlite }) => {
  sqlite.open().exec("CREATE TABLE failed_state (body TEXT); INSERT INTO failed_state VALUES ('retained')");
  writeFileSync(join(sqlite.resourcesDirectory, 'original.txt'), 'retained resource');
  console.log(`ARIADNE_FAILED_FIXTURE=${sqlite.root}`);
  expect('deliberate fixture failure').toBe('success');
});
