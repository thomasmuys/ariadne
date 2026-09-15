import type Database from 'better-sqlite3';
import { inTransaction } from '../../tooling/database-scenarios.ts';

// Synthetic demonstrations only. Future features must test their own application operations.
export function seedSyntheticRevisions(database: Database.Database): void {
  database.exec(`
    CREATE TABLE synthetic_current (id TEXT PRIMARY KEY, revision INTEGER NOT NULL, body TEXT NOT NULL);
    CREATE TABLE synthetic_history (id TEXT NOT NULL REFERENCES synthetic_current(id), revision INTEGER NOT NULL, body TEXT NOT NULL, PRIMARY KEY(id, revision));
    INSERT INTO synthetic_current VALUES ('sample', 1, 'original');
    INSERT INTO synthetic_history VALUES ('sample', 1, 'original');
  `);
}

export function readSyntheticRevision(database: Database.Database): number {
  const row = database
    .prepare<[], { revision: number }>(
      "SELECT revision FROM synthetic_current WHERE id = 'sample'",
    )
    .get();
  if (!row) throw new Error('Missing synthetic row');
  return row.revision;
}

export function writeSyntheticRevision(
  database: Database.Database,
  expectedRevision: number,
  body: string,
  checkpoint: (name: string) => void = () => {},
): 'committed' | 'stale' {
  return inTransaction(database, () => {
    const result = database
      .prepare(
        'UPDATE synthetic_current SET revision = revision + 1, body = ? WHERE id = ? AND revision = ?',
      )
      .run(body, 'sample', expectedRevision);
    if (result.changes === 0) return 'stale';
    checkpoint('after-current');
    database
      .prepare('INSERT INTO synthetic_history VALUES (?, ?, ?)')
      .run('sample', expectedRevision + 1, body);
    checkpoint('after-history');
    return 'committed';
  });
}

export function syntheticSnapshot(database: Database.Database) {
  return {
    current: database
      .prepare('SELECT * FROM synthetic_current ORDER BY id')
      .all(),
    history: database
      .prepare('SELECT * FROM synthetic_history ORDER BY id, revision')
      .all(),
  };
}
