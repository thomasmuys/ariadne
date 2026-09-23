import type { AppearancePreferences } from '../contracts/index.ts';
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

export interface Actor {
  readonly id: string;
  readonly kind: 'local-owner' | 'external';
}

/** Notification permissions grant the complete global feed, including all IDs
 * and sequence positions. An item-scoped policy must deny that capability. */
export type Access =
  | {
      readonly operation:
        | 'note:create'
        | 'note:list'
        | 'note:notifications'
        | 'resource:import'
        | 'resource:notifications'
        | 'appearance:read'
        | 'appearance:write';
    }
  | { readonly operation: 'note:read' | 'note:write'; readonly itemId: string }
  | { readonly operation: 'resource:read'; readonly resourceId: string };

/** A synchronous decision can be checked again inside an owning write transaction. */
export interface Authorization {
  allows(actor: Actor, access: Access): boolean;
}

export { AuthorizationDeniedError as ApplicationAuthorizationError };

export const localOwner: Actor = Object.freeze({
  id: 'local:owner',
  kind: 'local-owner',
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

export interface ApplicationOperations {
  readonly notes?: NoteOperations;
  readonly resources?: ResourceOperations;
  readonly appearance?: AppearanceOperations;
}

/** One callable contract for current adapters. Feature modules retain their writes. */
export function createApplicationService(
  actor: Actor,
  authorization: Authorization,
  operations: ApplicationOperations,
) {
  if (actor.kind !== 'local-owner' || actor.id !== localOwner.id)
    throw new AuthorizationDeniedError();
  const notes = operations.notes;
  const resources = operations.resources;
  const appearance = operations.appearance;
  const assert = (access: Access): void => {
    if (!authorization.allows(actor, access))
      throw new AuthorizationDeniedError();
  };
  const visible = (id: string): boolean =>
    authorization.allows(actor, { operation: 'note:read', itemId: id });
  return {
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
