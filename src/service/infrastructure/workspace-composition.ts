import { createHash, randomUUID } from 'node:crypto';
import { AuthorizationDeniedError } from '../../contracts/index.ts';
import type { Actor, Authorization } from '../application.ts';
import { authorshipOf, receiptActorKey } from '../attribution.ts';
import { createContainerOperations } from '../modules/content/index.ts';
import { SqliteContainerRepository } from '../modules/content/infrastructure/index.ts';
import { createMembershipOperations } from '../modules/relationships/index.ts';
import { SqliteMembershipRepository } from '../modules/relationships/infrastructure/index.ts';
import type { SqliteStore } from './sqlite-store.ts';

export function createLocalWorkspaceOperations(
  store: SqliteStore,
  actor: Actor,
  authorization: Authorization,
  repositories = {
    containers: new SqliteContainerRepository(store),
    memberships: new SqliteMembershipRepository(store),
  },
) {
  const now = () => new Date().toISOString();
  const fingerprint = (value: string) =>
    createHash('sha256').update(value).digest('hex');
  const containers = createContainerOperations(
    repositories.containers,
    {
      actor: receiptActorKey(actor),
      authorship: authorshipOf(actor),
      now,
      uuid: randomUUID,
      fingerprint,
      authorizeCreate: () => {
        if (!authorization.allows(actor, { operation: 'container:create' }))
          throw new AuthorizationDeniedError();
      },
      authorizeWrite: (id) => {
        if (
          !authorization.allows(actor, {
            operation: 'container:read',
            itemId: id,
          }) ||
          !authorization.allows(actor, {
            operation: 'container:write',
            itemId: id,
          })
        )
          throw new AuthorizationDeniedError();
      },
    },
  );
  const memberships = createMembershipOperations(
    repositories.memberships,
    {
      actor: receiptActorKey(actor),
      authorship: authorshipOf(actor),
      now,
      uuid: randomUUID,
      fingerprint,
      authorize: (command) => {
        if (
          !authorization.allows(actor, {
            operation: 'container:read',
            itemId: command.containerId,
          }) ||
          !authorization.allows(actor, {
            operation: 'item:read',
            itemId: command.memberId,
          }) ||
          !authorization.allows(actor, {
            operation: 'note:read',
            itemId: command.memberId,
          }) ||
          !authorization.allows(actor, {
            operation: 'membership:read',
            containerId: command.containerId,
            memberId: command.memberId,
          }) ||
          !authorization.allows(actor, {
            operation: 'membership:write',
            containerId: command.containerId,
            memberId: command.memberId,
          })
        )
          throw new AuthorizationDeniedError();
      },
    },
  );
  return { containers, memberships };
}
