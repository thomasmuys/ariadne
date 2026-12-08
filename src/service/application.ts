import type { AppearancePreferences } from '../contracts/index.ts';
import type { GroupedWrite } from '../contracts/grouped.ts';
import { AuthorizationDeniedError } from '../contracts/index.ts';
import type {
  NoteListEntry,
  NoteNotification,
  NoteRead,
  NoteWrite,
} from './modules/content/index.ts';
import type {
  ResourceNotification,
  ResourceRead,
  ResourceResolution,
  ResourceWrite,
} from './modules/resources/index.ts';
import type {
  ContainerRead,
  ContainerView,
  ContainerWrite,
  MembershipEntry,
  MembershipView,
  MembershipWrite,
} from '../contracts/index.ts';

export interface Actor {
  readonly id: string;
  readonly kind: 'local-owner' | 'external';
  /** Trusted authentication context, independent of the principal kind. */
  readonly authorship: 'human' | 'agent';
  readonly externalSessionId: string | null;
}

/** Notification permissions grant the complete global feed, including all IDs
 * and sequence positions. An item-scoped policy must deny that capability. */
export type Access =
  | {
      readonly operation:
        | 'note:create'
        | 'note:list'
        | 'note:notifications'
        | 'container:create'
        | 'container:list'
        | 'resource:import'
        | 'resource:notifications'
        | 'appearance:read'
        | 'appearance:write';
    }
  | { readonly operation: 'note:read' | 'note:write'; readonly itemId: string }
  | { readonly operation: 'resource:read'; readonly resourceId: string }
  | {
      readonly operation: 'container:read' | 'container:write' | 'item:read';
      readonly itemId: string;
    }
  | {
      readonly operation: 'membership:read' | 'membership:write';
      readonly containerId: string;
      readonly memberId: string;
    };

/** A synchronous decision can be checked again inside an owning write transaction. */
export interface Authorization {
  allows(actor: Actor, access: Access): boolean;
}

export { AuthorizationDeniedError as ApplicationAuthorizationError };

export const localOwner: Actor = Object.freeze({
  id: 'local:owner',
  kind: 'local-owner',
  authorship: 'human',
  externalSessionId: null,
});
export const localOwnerAuthorization: Authorization = {
  allows: (actor) => actor.kind === 'local-owner' && actor.id === localOwner.id,
};

export interface NoteOperations {
  execute(input: unknown): NoteWrite;
  read(id: string): NoteRead;
  list(): readonly NoteListEntry[];
  notifications(after: number): readonly NoteNotification[];
}
export interface ResourceOperations {
  importManaged(input: unknown): ResourceWrite;
  read(id: unknown): ResourceRead;
  resolve(id: unknown): ResourceResolution;
  notifications(after: unknown): readonly ResourceNotification[];
}
export interface AppearanceOperations {
  read(): AppearancePreferences;
  write(input: unknown): void;
}
export interface ContainerOperations {
  execute(input: unknown): ContainerWrite;
  read(id: string): ContainerRead;
  list(): readonly ContainerView[];
}
export interface MembershipOperations {
  execute(input: unknown): MembershipWrite;
  read(containerId: string, memberId: string): MembershipView;
  list(containerId: string): readonly MembershipEntry[];
}

export interface ApplicationOperations {
  readonly groups?: { execute(input: unknown): GroupedWrite };
  readonly notes?: NoteOperations;
  readonly resources?: ResourceOperations;
  readonly appearance?: AppearanceOperations;
  readonly containers?: ContainerOperations;
  readonly memberships?: MembershipOperations;
}

/** One callable contract for current adapters. Feature modules retain their writes. */
export function createApplicationService(
  actor: Actor,
  authorization: Authorization,
  operations: ApplicationOperations,
) {
  if (
    actor.kind !== 'local-owner' ||
    actor.id !== localOwner.id ||
    actor.authorship !== 'human' ||
    actor.externalSessionId !== null
  )
    throw new AuthorizationDeniedError();
  const notes = operations.notes;
  const groups = operations.groups;
  const resources = operations.resources;
  const appearance = operations.appearance;
  const containers = operations.containers;
  const memberships = operations.memberships;
  const assert = (access: Access): void => {
    if (!authorization.allows(actor, access))
      throw new AuthorizationDeniedError();
  };
  const visible = (id: string): boolean =>
    authorization.allows(actor, { operation: 'note:read', itemId: id });
  return {
    groups: groups && {
      execute(input: unknown): GroupedWrite {
        return groups.execute(input);
      },
    },
    containers: containers && {
      execute(input: unknown): ContainerWrite {
        if (
          typeof input === 'object' &&
          input !== null &&
          'kind' in input &&
          input.kind !== 'create' &&
          'itemId' in input &&
          typeof input.itemId === 'string'
        ) {
          assert({ operation: 'container:read', itemId: input.itemId });
          assert({ operation: 'container:write', itemId: input.itemId });
        } else assert({ operation: 'container:create' });
        return containers.execute(input);
      },
      read(id: string): ContainerRead {
        if (
          !authorization.allows(actor, {
            operation: 'container:read',
            itemId: id,
          })
        )
          return { status: 'missing' };
        return containers.read(id);
      },
      list(): readonly ContainerView[] {
        assert({ operation: 'container:list' });
        return containers.list().filter((entry) =>
          authorization.allows(actor, {
            operation: 'container:read',
            itemId: entry.itemId,
          }),
        );
      },
    },
    memberships: memberships && {
      execute(input: unknown): MembershipWrite {
        if (
          typeof input === 'object' &&
          input !== null &&
          'containerId' in input &&
          typeof input.containerId === 'string' &&
          'memberId' in input &&
          typeof input.memberId === 'string'
        ) {
          assert({ operation: 'container:read', itemId: input.containerId });
          assert({ operation: 'item:read', itemId: input.memberId });
          assert({ operation: 'note:read', itemId: input.memberId });
          assert({
            operation: 'membership:read',
            containerId: input.containerId,
            memberId: input.memberId,
          });
          assert({
            operation: 'membership:write',
            containerId: input.containerId,
            memberId: input.memberId,
          });
        }
        return memberships.execute(input);
      },
      read(containerId: string, memberId: string): MembershipView {
        assert({ operation: 'container:read', itemId: containerId });
        assert({ operation: 'item:read', itemId: memberId });
        assert({ operation: 'note:read', itemId: memberId });
        assert({ operation: 'membership:read', containerId, memberId });
        return memberships.read(containerId, memberId);
      },
      list(containerId: string): readonly MembershipEntry[] {
        assert({ operation: 'container:read', itemId: containerId });
        return memberships.list(containerId).filter(
          (entry) =>
            authorization.allows(actor, {
              operation: 'item:read',
              itemId: entry.membership.memberId,
            }) &&
            authorization.allows(actor, {
              operation: 'membership:read',
              containerId,
              memberId: entry.membership.memberId,
            }) &&
            (entry.type !== 'note' ||
              authorization.allows(actor, {
                operation: 'note:read',
                itemId: entry.membership.memberId,
              })),
        );
      },
    },
    notes: notes && {
      execute(input: unknown): NoteWrite {
        if (
          typeof input === 'object' &&
          input !== null &&
          'kind' in input &&
          input.kind === 'save' &&
          'itemId' in input &&
          typeof input.itemId === 'string'
        ) {
          assert({ operation: 'note:write', itemId: input.itemId });
          assert({ operation: 'note:read', itemId: input.itemId });
        } else assert({ operation: 'note:create' });
        return notes.execute(input);
      },
      read(id: string): NoteRead {
        if (!visible(id)) return { status: 'missing' };
        return notes.read(id);
      },
      list(): readonly NoteListEntry[] {
        assert({ operation: 'note:list' });
        return notes
          .list()
          .filter((entry) =>
            visible(
              entry.status === 'ready' ? entry.note.itemId : entry.itemId,
            ),
          );
      },
      notifications(after: number): readonly NoteNotification[] {
        assert({ operation: 'note:notifications' });
        const entries = notes.notifications(after);
        // This is a global sequence. Filtering would reveal hidden activity via gaps.
        if (entries.some((entry) => !visible(entry.itemId)))
          throw new AuthorizationDeniedError();
        return entries;
      },
    },
    resources: resources && {
      importManaged(input: unknown): ResourceWrite {
        assert({ operation: 'resource:import' });
        return resources.importManaged(input);
      },
      read(id: unknown): ResourceRead {
        if (
          typeof id === 'string' &&
          !authorization.allows(actor, {
            operation: 'resource:read',
            resourceId: id,
          })
        )
          return { status: 'missing' };
        return resources.read(id);
      },
      resolve(id: unknown): ResourceResolution {
        if (
          typeof id === 'string' &&
          !authorization.allows(actor, {
            operation: 'resource:read',
            resourceId: id,
          })
        )
          return { status: 'missing-resource' };
        return resources.resolve(id);
      },
      notifications(after: number): readonly ResourceNotification[] {
        assert({ operation: 'resource:notifications' });
        const entries = resources.notifications(after);
        if (
          entries.some(
            (entry) =>
              !authorization.allows(actor, {
                operation: 'resource:read',
                resourceId: entry.resourceId,
              }),
          )
        )
          throw new AuthorizationDeniedError();
        return entries;
      },
    },
    appearance: appearance && {
      read(): AppearancePreferences {
        assert({ operation: 'appearance:read' });
        return appearance.read();
      },
      write(input: unknown): void {
        assert({ operation: 'appearance:write' });
        appearance.write(input);
      },
    },
  };
}

export type ApplicationService = ReturnType<typeof createApplicationService>;
