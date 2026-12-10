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

  /** Every name the user gave; an unreadable copy counts as none. */
  names(): ConnectionNames {
    const raw = this.#db
      .select({ value: workspaceMeta.value })
      .from(workspaceMeta)
      .where(eq(workspaceMeta.key, NAMES_KEY))
      .get()?.value;
    if (raw === undefined) return {};
    try {
      const parsed = ConnectionNames.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : {};
    } catch {
      // Written by hand or by a broken build: the defaults still work.
      return {};
    }
  }

  /** Names `id`; an empty name puts its default back. Returns every name. */
  rename(id: ConnectionId, name: string): ConnectionNames {
    const names = { ...this.names() };
    if (name) names[id] = name;
    else delete names[id];
    const value = JSON.stringify(names);
    this.#db
      .insert(workspaceMeta)
      .values({ key: NAMES_KEY, value })
      .onConflictDoUpdate({ target: workspaceMeta.key, set: { value } })
      .run();
    return names;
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
