import {
  type AgentAccess,
  DEFAULT_HOST_PORT,
  type HostEvent,
  HostToken,
  RPC_SUBPROTOCOL,
  tokenFromSubprotocols,
} from '@ariadne/contracts';
import type { IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname } from 'node:path';
import { WebSocketServer, type WebSocket } from 'ws';
import type { ModelFactory } from './ai/ai.ts';
import {
  applyStagedRestore,
  forgetSetAsideKeys,
  pruneSetAside,
} from './backups/restore.ts';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { DiagnosticsLog } from './diagnostics/log.ts';
import { startPhases, timeHandlers } from './diagnostics/slow.ts';
import type { Embedder } from './embeddings.ts';
import { startFeatures } from './features.ts';
import { agentAccessProblem, health } from './health.ts';
import {
  collectAgentTools,
  collectHandlers,
  type Clients,
  type Connection,
} from './host-feature.ts';
import { AgentKeys } from './agent-keys.ts';
import { DEFAULT_MCP_PORT, startMcp, type RunningMcp } from './mcp.ts';
import { handleRpcMessage, type RpcHandlers } from './rpc.ts';
import type { RunQuery } from './runs/runs.ts';
import { Runs } from './runs/tracker.ts';
import { tokensMatch } from './token.ts';
import { openWorkspace } from './workspace.ts';

/** Largest message a client may send, in bytes. */
const MAX_MESSAGE_BYTES = 8 * 1024 * 1024;

/** How long shutdown waits for clients and in-flight calls before forcing. */
const SHUTDOWN_GRACE_MS = 1000;

export interface HostOptions {
  /** Path of the workspace SQLite file, or `:memory:`. */
  databasePath: string;
  /**
   * Secret every client must present (see `hostSubprotocols`). Any local
   * process can reach 127.0.0.1, so the host never runs without one.
   */
  token: HostToken;
  /** Port to listen on. 0 picks a free port. Defaults to `DEFAULT_HOST_PORT`. */
  port?: number;
  /**
   * Browser origins allowed to connect. Connections that send any other
   * `Origin` header are refused, so web pages cannot reach the host.
   * Clients that send no `Origin` (Node, Electron main) are always allowed.
   */
  allowedOrigins?: readonly string[];
  /** Folder with the SQL migrations. Defaults to the one next to the source. */
  migrationsFolder?: string;
  /** Builds AI models. Tests pass a fake; defaults to the real providers. */
  aiModel?: ModelFactory;
  /** Serves the workspace to agents over MCP. Off unless given. */
  mcp?: { token: string | (() => string); port?: number };
  /** How long editing must pause before a page version is saved. For tests. */
  versionPauseMs?: number;
  /**
   * Model for search by meaning. Off unless given, so tests never load or
   * download one.
   */
  embedder?: Embedder;
  /** How long after a change search by meaning catches up. For tests. */
  semanticDelayMs?: number;
  /** How long after the host starts search by meaning begins its first pass. For tests. */
  semanticStartMs?: number;
  /** The user's Documents folder, where new shared folders go; `~/Documents` when left out. */
  documentsFolder?: string;
  /** How long after the host starts the first read of linked folders begins. For tests. */
  folderReadDelayMs?: number;
  /** Tracks agent work in progress. Defaults to a new tracker. */
  runs?: Runs;
  /** The build this host runs, as `health` reports it. */
  version?: string;
  /** Starts Claude Code for agent runs. Tests pass a fake; defaults to the Agent SDK. */
  runQuery?: RunQuery;
  /**
   * Stops the process so the app starts a new host (after a restore). Without
   * it, a staged restore waits for the next start.
   */
  onRestart?: () => void;
  /** Where what goes wrong is kept. Defaults to a log in memory. */
  diagnostics?: DiagnosticsLog;
}

export interface RunningHost {
  /** The `ws://` address clients connect to. */
  url: string;
  port: number;
  /** Where agents reach the MCP server, when it is running. */
  mcpUrl?: string;
  /** Agent work in progress; an update waits until it is idle. */
  runs: Runs;
  /** Stops accepting connections, closes open ones and closes the database. */
  close(): Promise<void>;
}

/**
 * Applies a staged restore, deletes all but the newest copies restores set
 * aside, opens and migrates the database, then forgets any
 * API keys left in data set aside by a restore.
 */
function openHostDatabase(options: HostOptions): OpenedDatabase {
  const onDisk = options.databasePath !== ':memory:';
  if (onDisk) {
    const setAside = applyStagedRestore(options.databasePath);
    if (setAside)
      console.log(`[host] restored a backup; kept the old data in ${setAside}`);
    pruneSetAside(options.databasePath, setAside);
  }
  const database = openDatabase(
    options.databasePath,
    options.migrationsFolder === undefined
      ? {}
      : { migrationsFolder: options.migrationsFolder },
  );
  if (onDisk) forgetSetAsideKeys(options.databasePath);
  return database;
}

/**
 * Starts the RPC server on localhost, then opens the database and runs migrations.
 * Binding first makes the port a single-instance lock: a second host on the
 * same port fails before it touches the database.
 */
export async function startHost(options: HostOptions): Promise<RunningHost> {
  const startedAt = new Date();
  const phases = startPhases();
  const diagnostics = options.diagnostics ?? new DiagnosticsLog();
  let accessKnown!: (access: AgentAccess | undefined) => void;
  /** Settles once the MCP server for agents has started or failed to. */
  const agentAccess = new Promise<AgentAccess | undefined>(
    (resolve) => (accessKnown = resolve),
  );
  const runs = options.runs ?? new Runs();
  const agentKeys = new AgentKeys();
  const token = HostToken.parse(options.token);
  const allowedOrigins = new Set(options.allowedOrigins ?? []);
  let closing: Promise<void> | undefined;
  const wss = await listen(
    options.port ?? DEFAULT_HOST_PORT,
    (request) =>
      closing === undefined && isAllowed(request, token, allowedOrigins),
  );
  phases.phase('listen');

  let database: OpenedDatabase;
  try {
    database = openHostDatabase(options);
  } catch (error) {
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    throw error;
  }
  phases.phase('database');

  const dataFolder =
    options.databasePath === ':memory:'
      ? undefined
      : dirname(options.databasePath);
  const workspace = openWorkspace(database.db, { ...options, dataFolder });
  phases.phase('workspace');
  const connections = new Set<Connection>();
  const clients: Clients = {
    broadcast(event: HostEvent, to?: (connection: Connection) => boolean) {
      // Serialised once: page updates carry whole Yjs updates.
      const message = JSON.stringify(event);
      for (const connection of connections) {
        if (to && !to(connection)) continue;
        if (connection.socket.readyState === connection.socket.OPEN)
          connection.socket.send(message);
      }
    },
  };
  const features = startFeatures({
    db: database.db,
    workspace,
    clients,
    tracker: runs,
    agentKeys,
    aiModel: options.aiModel,
    // A stand-in Claude Code needs no installed program.
    claude: options.runQuery
      ? {
          query: options.runQuery,
          findClaudePath: () => Promise.resolve('claude'),
          // It lists none, so the pickers offer the current family.
          askClaudeModels: () => Promise.resolve([]),
        }
      : {},
    dataFolder,
    restart: options.onRestart ?? (() => undefined),
    diagnostics,
    folderReadDelayMs: options.folderReadDelayMs,
  });
  phases.phase('features');
  // A call over its budget is logged as slow, for Settings > Diagnostics.
  const handlers: RpcHandlers<Connection> = timeHandlers(
    {
      // Waits for the MCP start, so the first reply already says whether
      // agents can reach the workspace. `startMcp` only binds a port and
      // reads a local file: keep it quick, or the app's first call waits.
      health: async () => health(startedAt, options.version, await agentAccess),
      ...collectHandlers(features),
    },
    diagnostics,
  );
  const pending = new Set<Promise<void>>();

  wss.on('error', (error) => console.error('[host] server error', error));
  wss.on('connection', (socket: WebSocket) => {
    const connection: Connection = {
      socket,
      watching: new Set(),
      watchingRuns: new Set(),
    };
    connections.add(connection);
    socket.on('close', () => {
      connections.delete(connection);
      for (const feature of features) feature.disconnect?.(connection);
    });
    socket.on('error', (error) =>
      console.warn('[host] connection error', error.message),
    );
    socket.on('message', (data, isBinary) => {
      if (isBinary) {
        socket.close(1003, 'Binary messages are not supported');
        return;
      }
      const call = handleRpcMessage(data.toString(), handlers, connection).then(
        (response) => {
          if (socket.readyState === socket.OPEN) {
            socket.send(JSON.stringify(response));
          }
        },
      );
      pending.add(call);
      void call.finally(() => pending.delete(call));
    });
  });

  // Started once the app's own connections are handled, so a slow or
  // failing MCP start never leaves the socket without handlers.
  let mcp: RunningMcp | undefined;
  let access: AgentAccess | undefined;
  if (options.mcp) {
    try {
      const { pages, databases, tasks, comments, projects, activity } =
        workspace;
      const { semantic, files } = workspace;
      mcp = await startMcp({
        pages,
        templates: workspace.templates,
        daily: workspace.daily,
        databases,
        tasks,
        comments,
        projects,
        activity,
        semantic,
        files: (id) => files.info(id),
        userOnly: (id) => workspace.instructions.userOnly(id),
        sharedFolders: workspace.sharedFolders,
        runs,
        keys: agentKeys,
        ...collectAgentTools(features),
        ...options.mcp,
      });
      agentKeys.serving(mcp.url);
      access = { status: 'on', url: mcp.url };
    } catch (error) {
      // Agents lose access, but the app itself keeps working. The app says
      // why through `health`: a warning here is invisible in a packaged app.
      const reason = agentAccessProblem(
        error,
        options.mcp.port ?? DEFAULT_MCP_PORT,
      );
      access = { status: 'off', reason };
      console.warn(`[host] MCP server not started: ${reason}`);
    }
  }
  accessKnown(access);
  phases.phase('mcp');
  phases.report(diagnostics);

  const stopPurging = workspace.pages.trash.purgeHourly();
  const stopDatabases = workspace.pages.databases.purgeHourly();

  const port = (wss.address() as AddressInfo).port;

  return {
    url: `ws://127.0.0.1:${port}`,
    port,
    ...(mcp ? { mcpUrl: mcp.url } : {}),
    runs,
    close() {
      closing ??= (async () => {
        stopPurging();
        stopDatabases();
        agentKeys.serving(undefined);
        await mcp?.close();
        for (const feature of features) await feature.close?.();
        await closeConnections(wss);
        let graceTimer: NodeJS.Timeout | undefined;
        await Promise.race([
          Promise.allSettled(pending),
          new Promise((resolve) => {
            graceTimer = setTimeout(resolve, SHUTDOWN_GRACE_MS);
          }),
        ]);
        clearTimeout(graceTimer);
        // Edits still waiting for a pause become versions before the end.
        workspace.pages.flushHistory();
        await workspace.semantic?.close();
        // Calls still running after the grace period will see a closed database.
        database.close();
        // The port is the single-instance lock: free it only now, so the next
        // host never opens the file (or swaps a restore in) while this one
        // still writes to it.
        await new Promise<void>((resolve) => wss.close(() => resolve()));
      })();
      return closing;
    },
  };
}

/** Asks every client to leave, and cuts off those still there after the grace period. */
async function closeConnections(wss: WebSocketServer): Promise<void> {
  const gone = [...wss.clients].map(
    (client) =>
      new Promise<void>((resolve) => {
        if (client.readyState === client.CLOSED) resolve();
        else client.once('close', () => resolve());
      }),
  );
  for (const client of wss.clients) client.close(1001, 'Host shutting down');
  const timer = setTimeout(() => {
    for (const client of wss.clients) client.terminate();
  }, SHUTDOWN_GRACE_MS);
  await Promise.all(gone);
  clearTimeout(timer);
}

/** A connection must come from an allowed origin (or none) and carry the token. */
function isAllowed(
  request: IncomingMessage,
  token: string,
  allowedOrigins: ReadonlySet<string>,
): boolean {
  const origin = request.headers.origin;
  if (origin !== undefined && !allowedOrigins.has(origin)) return false;
  const offered = (request.headers['sec-websocket-protocol'] ?? '')
    .split(',')
    .map((protocol) => protocol.trim());
  return (
    offered.includes(RPC_SUBPROTOCOL) &&
    tokensMatch(tokenFromSubprotocols(offered), token)
  );
}

function listen(
  port: number,
  allow: (request: IncomingMessage) => boolean,
): Promise<WebSocketServer> {
  return new Promise((resolve, reject) => {
    const wss = new WebSocketServer({
      host: '127.0.0.1',
      port,
      maxPayload: MAX_MESSAGE_BYTES,
      verifyClient: ({ req }: { req: IncomingMessage }, done) =>
        allow(req) ? done(true) : done(false, 401, 'Unauthorized'),
      // Answer with the RPC protocol, never echo the token back.
      handleProtocols: (protocols) =>
        protocols.has(RPC_SUBPROTOCOL) ? RPC_SUBPROTOCOL : false,
    });
    wss.once('listening', () => {
      wss.off('error', reject);
      resolve(wss);
    });
    wss.once('error', reject);
  });
}
