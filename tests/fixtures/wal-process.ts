import Database from 'better-sqlite3';
import { SqliteStore } from '../../src/service/infrastructure/sqlite-store.ts';

const path = process.argv[2];
const mode = process.argv[3];
if (!path) throw new Error('Missing fixture database');
if (mode === 'lock') {
  const database = new Database(path);
  database.exec('BEGIN IMMEDIATE');
  process.send?.('locked');
  setTimeout(() => {
    database.exec('COMMIT');
    database.close();
    process.disconnect();
  }, 100);
} else if (mode === 'interrupt') {
  const store = new SqliteStore(path);
  store.transaction((session) => {
    session.run("INSERT INTO records VALUES (1, 'committed')");
  });
  store.transaction((session) => {
    session.run("UPDATE records SET body = 'uncommitted' WHERE id = 1");
    // Spill beyond SQLite's cache so the abrupt exit retains uncommitted WAL pages.
    for (let id = 2; id < 400; id++)
      session.run('INSERT INTO records VALUES (?, ?)', [id, 'x'.repeat(65536)]);
    process.send?.('writing');
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0);
  });
} else throw new Error('Unknown fixture mode');
