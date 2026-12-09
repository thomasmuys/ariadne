import {
  HOST_CONNECTION_FILE,
  HOST_TOKEN_ENV,
  HostToken,
} from '@ariadne/contracts';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { LocalEmbedder } from './embeddings.ts';
import { DEFAULT_MCP_PORT, mcpToken } from './mcp.ts';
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

const migrationsDir = process.env.ARIADNE_MIGRATIONS_DIR;
const tokenSetting = process.env[HOST_TOKEN_ENV];
// Keep launch-only settings out of every process the host starts later:
// ELECTRON_RUN_AS_NODE would make any Electron app it starts run as plain Node.
delete process.env.ARIADNE_MIGRATIONS_DIR;
delete process.env.ELECTRON_RUN_AS_NODE;
// Keep the secret out of every process the host starts later.
delete process.env[HOST_TOKEN_ENV];
const parsedToken = HostToken.safeParse(tokenSetting);
if (tokenSetting && !parsedToken.success) {
  throw new Error(`${HOST_TOKEN_ENV} is not a valid host token`);
}
const token = parsedToken.success ? parsedToken.data : createHostToken();
const connectionFile = join(dataDir, HOST_CONNECTION_FILE);

let stopRequested = false;
const running: { host?: RunningHost } = {};
function stop(exitCode = 0): void {
  if (stopRequested) return;
  stopRequested = true;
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
process.on('disconnect', () => stop());
process.on('message', (message: unknown) => {
  if (
    typeof message === 'object' &&
    message !== null &&
    'type' in message &&
    message.type === 'shutdown'
  ) {
    stop();
  }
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
});
running.host = host;

if (stopRequested) {
  stopRequested = false;
  stop();
} else {
  try {
    writeConnectionFile(connectionFile, {
      url: host.url,
      token,
      pid: process.pid,
    });
  } catch (error) {
    console.error('[host] could not write the connection file', error);
    stop(1);
  }
  if (!stopRequested) {
    console.log(`[host] listening on ${host.url}`);
    if (host.mcpUrl) console.log(`[host] MCP server on ${host.mcpUrl}`);
    if (process.connected) process.send?.({ type: 'ready', url: host.url });
  }
}
