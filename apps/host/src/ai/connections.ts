import {
  ConnectionNames,
  isAddedConnection,
  type AddedConnection,
  type ConnectionId,
  type ConnectionSetup,
  type DefaultConnectionId,
  RunHarness,
  type ConnectionStatus,
  type RpcMethodName,
} from '@ariadne/contracts';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { agentRuns, workspaceMeta } from '../db/schema.ts';
import { RpcError } from '../rpc.ts';
import type { IdentityStore } from '../identities/store.ts';
import { signInFolderEnv } from './sign-in-folder.ts';
import { runSignOut, SIGN_OUT_ARGS, SignIns } from './sign-ins.ts';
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
export function connectionFeature(
  { db, clients, claude, workspace }: HostContext,
  /** Lists a tool's models again once its sign-in changed. */
  models: { forgetModels(harness: RunHarness): void },
): HostFeature<
  Exclude<
    Extract<RpcMethodName, `connections.${string}`>,
    'connections.test' | 'connections.installPlan' | 'connections.install'
  >
> {
  const names = new ConnectionNameStore(db);
  const { connections: added, identities } = workspace;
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
  const signIns = new SignIns({
    programs: {
      claude: { path: access.claude.claudePath, env: access.claude.env },
      codex: { path: access.codex.path, env: access.codex.env },
    },
    connections: added,
    emit: (signIn) =>
      clients.broadcast({
        type: 'event',
        event: 'connections.signIn',
        data: signIn,
      }),
  });
  /** The pickers list the models of a tool's own sign-in, not an added one's. */
  const forgetModelsOf = (id: ConnectionId) => {
    const harness = RunHarness.safeParse(id);
    if (harness.success) models.forgetModels(harness.data);
  };
  const signedIn = new SignedInWatch(forgetModelsOf);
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
      'connections.status': async () => {
        const statuses = await connectionStatuses(access, added.list());
        signedIn.saw(statuses);
        return statuses;
      },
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
        refuseIfInUse(db, id, 'Remove it');
        refuseIfPicked(identities, id);
        signIns.stop(id);
        await added.remove(id, (found) => signOutBeforeRemoving(access, found));
        return changed(connection);
      },
      'connections.signIn': ({ id }) => signIns.start(id),
      'connections.signInCode': ({ id, code }) => {
        signIns.code(id, code);
        return null;
      },
      'connections.signInStop': ({ id }) => {
        signIns.stop(id);
        return null;
      },
      'connections.signOut': async ({ id }) => {
        refuseIfInUse(db, id, 'Sign out');
        await signIns.signOut(id);
        forgetModelsOf(id);
        return null;
      },
    },
    close: () => {
      signIns.close();
      return Promise.resolve();
    },
  };
}

/**
 * Refuses to remove or sign out a connection that a run is working,
 * waiting or queued on: its agent signs in from that connection's folder.
 * A run on a tool's default connection names no connection.
 */
export function refuseIfInUse(
  db: WorkspaceDb,
  id: ConnectionId,
  step: string,
): void {
  const onConnection = isAddedConnection(id)
    ? eq(agentRuns.connection, id)
    : id === 'local'
      ? undefined
      : and(isNull(agentRuns.connection), eq(agentRuns.harness, id));
  if (!onConnection) return;
  const busy = db
    .select({ id: agentRuns.id })
    .from(agentRuns)
    .where(
      and(
        onConnection,
        inArray(agentRuns.status, ['queued', 'running', 'waiting']),
      ),
    )
    .all().length;
  if (busy > 0)
    throw new RpcError(
      'bad_request',
      `${busy === 1 ? 'A run is' : `${busy} runs are`} working on this connection. ${step} once ${busy === 1 ? 'it ends' : 'they end'}.`,
    );
}

/**
 * Refuses to remove a connection an identity picks: its projects would have
 * nothing to sign in with, and must not fall back to another account.
 */
function refuseIfPicked(identities: IdentityStore, id: string): void {
  const names = identities.usingConnection(id);
  if (names.length > 0)
    throw new RpcError(
      'bad_request',
      `${names.join(', ')} ${names.length === 1 ? 'uses' : 'use'} this connection. Pick another one in Settings › Identities first.`,
    );
}

/**
 * Signs the tool out in a connection's folder before it is deleted, so it
 * also lets go of what it keeps outside the folder (Claude Code's Keychain
 * entry on macOS). Best effort: a tool that is gone or fails still leaves
 * nothing behind in the folder, which is deleted next. Gemini CLI has no
 * command for it; its login is a file in the folder.
 */
async function signOutBeforeRemoving(
  access: ConnectionAccess,
  connection: AddedConnection,
): Promise<void> {
  const { harness } = connection;
  if (harness === 'gemini') return;
  const tool =
    harness === 'claude'
      ? { path: await access.claude.claudePath(), env: access.claude.env }
      : { path: await access.codex.path(), env: access.codex.env };
  if (!tool.path) return;
  const failure = await runSignOut(tool.path, SIGN_OUT_ARGS[harness], {
    ...tool.env,
    ...signInFolderEnv(harness, connection.folder),
  });
  if (failure)
    console.warn('[connections] signing out before removing failed', {
      connection: connection.id,
      error: failure,
    });
}

/**
 * Whether each connection was signed in when its status was last read: a
 * change (a sign-in or sign-out in Settings or a terminal) means the models
 * its tool offers may have changed too, as a plan's do.
 */
export class SignedInWatch {
  readonly #changed: (id: ConnectionId) => void;
  readonly #seen = new Map<ConnectionId, boolean | null>();

  constructor(changed: (id: ConnectionId) => void) {
    this.#changed = changed;
  }

  saw(statuses: readonly ConnectionStatus[]): void {
    for (const { id, signedIn } of statuses) {
      const before = this.#seen.get(id);
      this.#seen.set(id, signedIn);
      if (before !== undefined && before !== signedIn) this.#changed(id);
    }
  }
}
