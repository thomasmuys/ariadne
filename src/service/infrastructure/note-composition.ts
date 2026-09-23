import { createHash, randomUUID } from 'node:crypto';
import { createNoteOperations } from '../modules/content/index.ts';
import { SqliteNoteRepository } from '../modules/content/infrastructure/index.ts';
import type { SqliteStore } from './sqlite-store.ts';

/** Worker composition keeps trusted local identity and infrastructure private. */
export function createLocalNoteOperations(store: SqliteStore) {
  return createNoteOperations(new SqliteNoteRepository(store), {
    actor: 'local:owner',
    now: () => new Date().toISOString(),
    uuid: randomUUID,
    fingerprint: (value) => createHash('sha256').update(value).digest('hex'),
  });
}
