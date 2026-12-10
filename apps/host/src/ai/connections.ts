import {
  ConnectionNames,
  type ConnectionId,
  type RpcMethodName,
} from '@ariadne/contracts';
import { eq } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { workspaceMeta } from '../db/schema.ts';
import type { HostContext, HostFeature } from '../host-feature.ts';

/** Where the names the user gave connections are kept, as JSON. */
const NAMES_KEY = 'connections.names';

/**
 * The names the user gave connections (the routes a model comes through),
 * so every picker in every window shows the same ones.
 */
export class ConnectionNameStore {
  readonly #db: WorkspaceDb;

  constructor(db: WorkspaceDb) {
    this.#db = db;
  }

  /** Every name the user gave to a connection this build knows. */
  names(): ConnectionNames {
    const names: ConnectionNames = {};
    for (const [key, name] of Object.entries(this.#stored())) {
      const one = ConnectionNames.safeParse({ [key]: name });
      if (one.success) Object.assign(names, one.data);
    }
    return names;
  }

  /**
   * Names `id`; an empty name puts its default back. Returns every name.
   * Names of connections this build doesn't know (from a newer one) stay.
   */
  rename(id: ConnectionId, name: string): ConnectionNames {
    const stored = this.#stored();
    if (name) stored[id] = name;
    else delete stored[id];
    const value = JSON.stringify(stored);
    this.#db
      .insert(workspaceMeta)
      .values({ key: NAMES_KEY, value })
      .onConflictDoUpdate({ target: workspaceMeta.key, set: { value } })
      .run();
    return this.names();
  }

  /** The stored names as written; an unreadable copy counts as none. */
  #stored(): Record<string, unknown> {
    const raw = this.#db
      .select({ value: workspaceMeta.value })
      .from(workspaceMeta)
      .where(eq(workspaceMeta.key, NAMES_KEY))
      .get()?.value;
    if (raw === undefined) return {};
    try {
      const parsed: unknown = JSON.parse(raw);
      return typeof parsed === 'object' &&
        parsed !== null &&
        !Array.isArray(parsed)
        ? { ...(parsed as Record<string, unknown>) }
        : {};
    } catch {
      // Written by hand or by a broken build: the defaults still work.
      return {};
    }
  }
}

/** Connection names, told to every other client when one changes. */
export function connectionFeature({
  db,
  clients,
}: HostContext): HostFeature<Extract<RpcMethodName, `connections.${string}`>> {
  const store = new ConnectionNameStore(db);
  return {
    handlers: {
      'connections.names': () => store.names(),
      'connections.rename': ({ id, name }, connection) => {
        const names = store.rename(id, name);
        clients.broadcast(
          { type: 'event', event: 'connections.changed', data: { names } },
          (other) => other !== connection,
        );
        return names;
      },
    },
  };
}
