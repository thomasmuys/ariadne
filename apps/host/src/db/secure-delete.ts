import type Database from 'better-sqlite3';

/**
 * Runs `work` with `secure_delete` on, so what it deletes or frees is
 * zeroed in the file, then puts the setting back as it was.
 */
export function withSecureDelete<T>(
  sqlite: Database.Database,
  work: () => T,
): T {
  const before = sqlite.pragma('secure_delete', { simple: true });
  sqlite.pragma('secure_delete = ON');
  try {
    return work();
  } finally {
    sqlite.pragma(`secure_delete = ${Number(before)}`);
  }
}
