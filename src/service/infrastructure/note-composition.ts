import { createHash, randomUUID } from 'node:crypto';
import { createNoteOperations } from '../modules/content/index.ts';
import { SqliteNoteRepository } from '../modules/content/infrastructure/index.ts';
import type { SqliteStore } from './sqlite-store.ts';
import type { Actor, Authorization } from '../application.ts';
import { authorshipOf, receiptActorKey } from '../attribution.ts';
import { AuthorizationDeniedError } from '../../contracts/index.ts';

/** Worker composition keeps trusted local identity and infrastructure private. */
export function createLocalNoteOperations(
  store: SqliteStore,
  actor: Actor,
  authorization: Authorization,
  repository = new SqliteNoteRepository(store),
) {
  return createNoteOperations(repository, {
    actor: receiptActorKey(actor),
    authorship: authorshipOf(actor),
    authorizeWrite: (command) => {
      const access =
        command.kind === 'create'
          ? { operation: 'note:create' as const }
          : { operation: 'note:write' as const, itemId: command.itemId };
      if (!authorization.allows(actor, access))
        throw new AuthorizationDeniedError();
      if (
        command.kind === 'save' &&
        !authorization.allows(actor, {
          operation: 'note:read',
          itemId: command.itemId,
        })
      )
        throw new AuthorizationDeniedError();
    },
    now: () => new Date().toISOString(),
    uuid: randomUUID,
    fingerprint: (value) => createHash('sha256').update(value).digest('hex'),
  });
}
