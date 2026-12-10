// Seeds a large workspace into a data folder before the app first opens it:
//
//   node apps/host/src/benchmark/seed-main.ts <data folder> <folders root>
//
// Prints what the benchmark needs to find (`SeededWorkspace`) as JSON on
// the last line. Run by `scripts/benchmark/run.mjs`.
import { join } from 'node:path';
import { openDatabase } from '../db/index.ts';
import { openWorkspace } from '../workspace.ts';
import { seedWorkspace } from './seed.ts';
import { LARGE_WORKSPACE } from './sizes.ts';

const [dataDir, foldersRoot] = process.argv.slice(2);
if (!dataDir || !foldersRoot) {
  console.error('Usage: seed-main.ts <data folder> <folders root>');
  process.exit(2);
}
const started = Date.now();
const database = openDatabase(join(dataDir, 'workspace.sqlite'));
try {
  const { db } = database;
  const workspace = openWorkspace(db, {});
  const seeded = seedWorkspace({
    db,
    workspace,
    sizes: LARGE_WORKSPACE,
    foldersRoot,
  });
  console.error(`Seeded in ${Math.round((Date.now() - started) / 1000)} s`);
  console.log(JSON.stringify(seeded));
} finally {
  database.close();
}
