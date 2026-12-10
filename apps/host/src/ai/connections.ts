import {
  ConnectionNames,
  isAddedConnection,
  type AddedConnection,
  type ConnectionSetup,
  type DefaultConnectionId,
  type RpcMethodName,
} from '@ariadne/contracts';
import { and, eq, inArray } from 'drizzle-orm';
import { execFile } from 'node:child_process';
import type { WorkspaceDb } from '../db/index.ts';
import { agentRuns, workspaceMeta } from '../db/schema.ts';
import { RpcError } from '../rpc.ts';
import { AddedConnections } from './added-connections.ts';
import { signInFolderEnv, signOutArgs } from './sign-in-folder.ts';
import { acpAccess } from '../acp/acp-access.ts';
import { ANTIGRAVITY_CLI, COPILOT_CLI, GEMINI_CLI } from '../acp/acp-agents.ts';
import { claudeAccess } from '../claude-code/claude-complete.ts';
import { codexAccess } from '../codex/codex.ts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import {
  connectionStatuses,
  type ConnectionAccess,
} from './connection-status.ts';
import { LocalModels } from './local.ts';
import { latestVersions } from '../tool-install/latest-version.ts';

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
  rename(id: DefaultConnectionId, name: string): ConnectionNames {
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

/**
 * Connections: their names and the ones the user added, told to every
 * other client when one changes, and how each is set up. Its live test is
 * the assistant's (`conversations/connection-test.ts`).
 */
export function connectionFeature({
  db,
  clients,
  claude,
  dataFolder,
}: HostContext): HostFeature<
  Exclude<
    Extract<RpcMethodName, `connections.${string}`>,
    'connections.test' | 'connections.installPlan' | 'connections.install'
  >
> {
  const names = new ConnectionNameStore(db);
  const added = new AddedConnections({ db, dataFolder });
  const access: ConnectionAccess = {
    claude: claudeAccess(claude),
    codex: codexAccess(),
    acp: {
      gemini: acpAccess(GEMINI_CLI),
      antigravity: acpAccess(ANTIGRAVITY_CLI),
      copilot: acpAccess(COPILOT_CLI),
    },
    local: new LocalModels({ db }),
    latest: latestVersions(),
  };
  const setup = (): ConnectionSetup => ({
    names: names.names(),
    added: added.list(),
  });
  /** The setup as it is now, told to every client but `connection`. */
  const changed = (connection: unknown): ConnectionSetup => {
    const now = setup();
    clients.broadcast(
      { type: 'event', event: 'connections.changed', data: now },
      (other) => other !== connection,
    );
    return now;
  };
  return {
    handlers: {
      'connections.status': () => connectionStatuses(access, added.list()),
      'connections.list': () => setup(),
      'connections.rename': ({ id, name }, connection) => {
        if (isAddedConnection(id)) added.rename(id, name);
        else names.rename(id, name);
        return changed(connection);
      },
      'connections.add': async (params, connection) => {
        await added.add(params);
        return changed(connection);
      },
      'connections.remove': async ({ id }, connection) => {
        refuseIfInUse(db, id);
        await added.remove(id, (found) => signOut(access, found));
        return changed(connection);
      },
    },
  };
}

/**
 * Refuses to remove a connection that a run is working, waiting or queued
 * on: its agent signs in from that connection's folder.
 */
function refuseIfInUse(db: WorkspaceDb, id: string): void {
  const busy = db
    .select({ id: agentRuns.id })
    .from(agentRuns)
    .where(
      and(
        eq(agentRuns.connection, id),
        inArray(agentRuns.status, ['queued', 'running', 'waiting']),
      ),
    )
    .all().length;
  if (busy > 0)
    throw new RpcError(
      'bad_request',
      `${busy === 1 ? 'A run is' : `${busy} runs are`} working on this connection. Remove it once ${busy === 1 ? 'it ends' : 'they end'}.`,
    );
}

/** Longest a sign-out may take before the folder is deleted all the same. */
const SIGN_OUT_TIMEOUT_MS = 15_000;

/**
 * Signs the tool out in a connection's folder before it is deleted, so it
 * also lets go of what it keeps outside the folder (Claude Code's Keychain
 * entry on macOS). Best effort: a tool that is gone or fails still leaves
 * nothing behind in the folder, which is deleted next.
 */
async function signOut(
  access: ConnectionAccess,
  connection: AddedConnection,
): Promise<void> {
  const args = signOutArgs(connection.harness);
  const path =
    connection.harness === 'claude'
      ? await access.claude.claudePath()
      : connection.harness === 'codex'
        ? await access.codex.path()
        : undefined;
  if (!args || !path) return;
  const base =
    connection.harness === 'claude' ? access.claude.env : access.codex.env;
  await new Promise<void>((done) => {
    execFile(
      path,
      args.slice(1),
      {
        env: {
          ...base,
          ...signInFolderEnv(connection.harness, connection.folder),
        },
        timeout: SIGN_OUT_TIMEOUT_MS,
        windowsHide: true,
      },
      (error) => {
        if (error)
          console.warn('[connections] signing out before removing failed', {
            connection: connection.id,
            error: error.message,
          });
        done();
      },
    );
  });
}
