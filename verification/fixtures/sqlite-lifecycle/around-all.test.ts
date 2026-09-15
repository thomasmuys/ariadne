import { existsSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { aroundAll } from 'vitest';
import { sqliteTest } from '../../../tests/fixtures/sqlite.ts';

let root: string;
sqliteTest('retains a passing body when its normal aroundAll hook later fails', ({ sqlite }) => {
  root = sqlite.root;
  sqlite.open().exec("CREATE TABLE around_all_state (body TEXT); INSERT INTO around_all_state VALUES ('needed after aroundAll failure')");
  writeFileSync(join(sqlite.resourcesDirectory, 'resource.txt'), 'needed after aroundAll failure');
  const reportDirectory = process.env.ARIADNE_LIFECYCLE_REPORT_DIRECTORY;
  if (reportDirectory) writeFileSync(join(reportDirectory, 'aroundAll.txt'), sqlite.root);
});
aroundAll(async (runSuite) => {
  await runSuite();
  if (!existsSync(root)) throw new Error('fixture disappeared before aroundAll failure');
  throw new Error('independent control review inner aroundAll failure');
});
