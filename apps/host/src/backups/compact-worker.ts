import Database from 'better-sqlite3';
import { parentPort, workerData } from 'node:worker_threads';
import type { CompactAsk } from './compact.ts';

/*
 * Drops the shared files from a backup copy that a restore is about to
 * swap in, and compacts the file, in a thread of its own: on a backup
 * holding gigabytes `VACUUM` takes a while, and the host keeps answering
 * meanwhile. It answers once and ends.
 */

function compact({ path, tables }: CompactAsk): void {
  const sqlite = new Database(path, { fileMustExist: true });
  try {
    const present = sqlite
      .prepare<[string], number>(
        "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = ?",
      )
      .pluck();
    const found = tables.filter((table) => present.get(table) === 1);
    if (found.length === 0) return;
    for (const table of found) sqlite.exec(`DROP TABLE "${table}"`);
    // The files' pages would otherwise stay in the workspace as free space.
    sqlite.exec('VACUUM');
  } finally {
    sqlite.close();
  }
}

try {
  compact(workerData as CompactAsk);
  parentPort?.postMessage({ ok: true });
} catch (error) {
  parentPort?.postMessage({
    ok: false,
    error: error instanceof Error ? error.message : String(error),
  });
}
