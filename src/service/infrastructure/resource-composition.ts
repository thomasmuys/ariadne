import { createHash, randomUUID } from 'node:crypto';
import { createResourceOperations } from '../modules/resources/index.ts';
import {
  ManagedObjectStore,
  SqliteResourceRepository,
} from '../modules/resources/infrastructure/index.ts';
import type { SqliteStore } from './sqlite-store.ts';
import type { Actor, Authorization } from '../application.ts';
import { authorshipOf, receiptActorKey } from '../attribution.ts';
import { AuthorizationDeniedError } from '../../contracts/index.ts';

/** Main supplies the trusted personal-data resources root to its worker. */
export function createLocalResourceOperations(
  store: SqliteStore,
  resourcesRoot: string,
  actor: Actor,
  authorization: Authorization,
) {
  return createResourceOperations(
    new SqliteResourceRepository(store),
    new ManagedObjectStore(resourcesRoot),
    {
      actor: receiptActorKey(actor),
      authorship: authorshipOf(actor),
      authorizeImport: () => {
        if (!authorization.allows(actor, { operation: 'resource:import' }))
          throw new AuthorizationDeniedError();
      },
      now: () => new Date().toISOString(),
      uuid: randomUUID,
      fingerprint: (value) => createHash('sha256').update(value).digest('hex'),
    },
  );
}
