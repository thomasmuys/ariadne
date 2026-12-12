import {
  HOST_CONNECTION_FILE,
  HOST_TOKEN_ENV,
  HostToken,
} from '@ariadne/contracts';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { captureConsole, DiagnosticsLog } from './diagnostics/log.ts';
import { LocalEmbedder } from './embeddings.ts';
import { DEFAULT_MCP_PORT } from './mcp.ts';
import { mcpToken } from './mcp-token.ts';
import { Runs } from './runs/tracker.ts';
import { startHost, type RunningHost } from './server.ts';
import {
  createHostToken,
  removeConnectionFile,
  writeConnectionFile,
} from './token.ts';

/**
 * Starts the host as a standalone process and stops it cleanly on a signal.
 * When started by a parent with an IPC channel (the desktop app), it also
 * reports `{ type: 'ready', url }`, and shuts down on a `{ type: 'shutdown' }`
 * message or when the parent goes away, since Windows has no SIGTERM.
 *
 * Before the app installs an update it sends `{ type: 'stop-when-idle' }`.
 * The host answers `{ type: 'stopping-when-idle' }`, keeps running after the
 * app has gone, and stops once no agent work is in progress (or after an
 * hour at most, so an agent that never pauses cannot keep an old build
 * running), so the next version's app can start a host on the new build.
 *
 * The connection token comes from `ARIADNE_HOST_TOKEN` (set by a parent) or is
 * generated. The URL and token are written to `<data dir>/host.json` for other
 * local clients.
 */
const dataDir = process.env.ARIADNE_DATA_DIR ?? join(homedir(), '.ariadne');

// The Windows build checks that search by meaning runs, then stops.
if (process.env.ARIADNE_SELFTEST === 'semantic') {
  const { semanticSelfTest } = await import('./selftest.ts');
  try {
    console.log(
      `[host] search by meaning works: ${await semanticSelfTest(join(dataDir, 'models'))}`,
    );
    process.exit(0);
  } catch (error) {
    console.error('[host] search by meaning does not work', error);
    process.exit(1);
  }
}
// What the host logs from here on is also kept for Settings > Diagnostics.
const diagnostics = new DiagnosticsLog({ folder: dataDir });
captureConsole(diagnostics, 'host');

const portSetting = process.env.ARIADNE_HOST_PORT;
const port = portSetting ? Number(portSetting) : undefined;
if (
  port !== undefined &&
  !(Number.isInteger(port) && port >= 0 && port <= 65535)
) {
  throw new Error(`ARIADNE_HOST_PORT is not a valid port: ${portSetting}`);
}

const mcpPortSetting = process.env.ARIADNE_MCP_PORT;
const mcpPort = mcpPortSetting ? Number(mcpPortSetting) : DEFAULT_MCP_PORT;
if (!(Number.isInteger(mcpPort) && mcpPort >= 0 && mcpPort <= 65535)) {
  throw new Error(`ARIADNE_MCP_PORT is not a valid port: ${mcpPortSetting}`);
}

// `off` turns search by meaning off, so the model is never downloaded.
const semanticOff = process.env.ARIADNE_SEMANTIC_SEARCH === 'off';
// How long an agent counts as at work after its last MCP call. For tests.
const quietSetting = process.env.ARIADNE_AGENT_QUIET_MS;
const quietMs = quietSetting ? Number(quietSetting) : undefined;
if (quietMs !== undefined && !(Number.isInteger(quietMs) && quietMs >= 0)) {
  throw new Error(`ARIADNE_AGENT_QUIET_MS is not valid: ${quietSetting}`);
}

const migrationsDir = process.env.ARIADNE_MIGRATIONS_DIR;
// The app passes the system's Documents folder, which may be on OneDrive.
const documentsDir = process.env.ARIADNE_DOCUMENTS_DIR || undefined;
const version = process.env.ARIADNE_HOST_VERSION || undefined;
const tokenSetting = process.env[HOST_TOKEN_ENV];
// Keep launch-only settings out of every process the host starts later:
// ELECTRON_RUN_AS_NODE would make any Electron app it starts run as plain Node,
// and NODE_COMPILE_CACHE (read once, at start) would have agents' Node tools
// write into the host's code cache.
delete process.env.ARIADNE_MIGRATIONS_DIR;
delete process.env.ARIADNE_HOST_VERSION;
delete process.env.ARIADNE_DOCUMENTS_DIR;
delete process.env.ELECTRON_RUN_AS_NODE;
delete process.env.NODE_COMPILE_CACHE;
// Keep the secret out of every process the host starts later.
delete process.env[HOST_TOKEN_ENV];
const parsedToken = HostToken.safeParse(tokenSetting);
if (tokenSetting && !parsedToken.success) {
  throw new Error(`${HOST_TOKEN_ENV} is not a valid host token`);
}
const token = parsedToken.success ? parsedToken.data : createHostToken();
const connectionFile = join(dataDir, HOST_CONNECTION_FILE);

/** The longest a handed-over host keeps waiting for agents to pause. */
const MAX_HANDOVER_MS = 60 * 60_000;

/** A property, so a check after `await startHost` sees a stop made meanwhile. */
const shutdown = { requested: false };
/** Set once the app asked us to outlive it until agent work is done. */
let stopWhenIdle = false;
const running: { host?: RunningHost } = {};
function stop(exitCode = 0): void {
  if (shutdown.requested) return;
  shutdown.requested = true;
  // A stop during startup is picked up once startHost returns.
  if (running.host) {
    void running.host.close().finally(() => {
      try {
        removeConnectionFile(connectionFile, token);
      } catch (error) {
        console.error('[host] could not remove the connection file', error);
      }
      process.exit(exitCode);
    });
  }
}

// Register before starting, so a parent that leaves during startup is not missed.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, () => stop());
}
process.on('disconnect', () => {
  if (!stopWhenIdle) stop();
});
process.on('message', (message: unknown) => {
  const type =
    typeof message === 'object' && message !== null && 'type' in message
      ? message.type
      : undefined;
  if (type === 'shutdown') stop();
  else if (type === 'stop-when-idle' && !stopWhenIdle) {
    stopWhenIdle = true;
    setTimeout(() => {
      console.log('[host] agent work is still going; stopping for the update');
      stop();
    }, MAX_HANDOVER_MS).unref();
    // The app's output pipes go away with it; a write must not crash us.
    process.stdout.on('error', () => undefined);
    process.stderr.on('error', () => undefined);
    if (process.connected) process.send?.({ type: 'stopping-when-idle' });
    void whenStarted.then((host) =>
      host.runs.whenIdle().then(() => {
        console.log('[host] agent work is done; stopping for the update');
        stop();
      }),
    );
  }
});
let started!: (host: RunningHost) => void;
const whenStarted = new Promise<RunningHost>((resolve) => {
  started = resolve;
});

const host = await startHost({
  databasePath: join(dataDir, 'workspace.sqlite'),
  token,
  ...(port === undefined ? {} : { port }),
  // Agents read this token from <data dir>/mcp-token (see docs/mcp.md).
  mcp: { token: () => mcpToken(join(dataDir, 'mcp-token')), port: mcpPort },
  // Packaged builds bundle the host and ship the migrations next to it.
  ...(migrationsDir ? { migrationsFolder: migrationsDir } : {}),
  // The model is downloaded into the data folder once, then runs locally.
  ...(semanticOff
    ? {}
    : { embedder: new LocalEmbedder({ cacheDir: join(dataDir, 'models') }) }),
  ...(version ? { version } : {}),
  ...(documentsDir ? { documentsFolder: documentsDir } : {}),
  runs: new Runs(quietMs === undefined ? {} : { quietMs }),
  // After a restore: the app starts a new host, which swaps the backup in.
  onRestart: () => stop(),
  diagnostics,
});
running.host = host;
started(host);

/** Tells clients where we are; stops the host when that fails. */
function publishConnection(): boolean {
  try {
    writeConnectionFile(connectionFile, {
      url: host.url,
      token,
      pid: process.pid,
    });
    return true;
  } catch (error) {
    console.error('[host] could not write the connection file', error);
    stop(1);
    return false;
  }
}

if (shutdown.requested) {
  shutdown.requested = false;
  stop();
} else if (publishConnection()) {
  console.log(`[host] listening on ${host.url}`);
  if (host.mcpUrl) console.log(`[host] MCP server on ${host.mcpUrl}`);
  if (process.connected) process.send?.({ type: 'ready', url: host.url });
}
