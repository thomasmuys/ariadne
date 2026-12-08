import { HOST_TOKEN_ENV, HOST_TOKEN_FILE, HostToken } from '@ariadne/contracts';
import { rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { startHost, type RunningHost } from './server.ts';
import { createHostToken, writeTokenFile } from './token.ts';

/**
 * Starts the host as a standalone process and stops it cleanly on a signal.
 * When started by a parent with an IPC channel (the desktop app), it also
 * reports `{ type: 'ready', url }`, and shuts down on a `{ type: 'shutdown' }`
 * message or when the parent goes away, since Windows has no SIGTERM.
 *
 * The connection token comes from `ARIADNE_HOST_TOKEN` (set by a parent) or is
 * generated, and is written to `<data dir>/host.token` for other local clients.
 */
const dataDir = process.env.ARIADNE_DATA_DIR ?? join(homedir(), '.ariadne');
const portSetting = process.env.ARIADNE_HOST_PORT;
const port = portSetting ? Number(portSetting) : undefined;
if (
  port !== undefined &&
  !(Number.isInteger(port) && port >= 0 && port <= 65535)
) {
  throw new Error(`ARIADNE_HOST_PORT is not a valid port: ${portSetting}`);
}

const tokenSetting = process.env[HOST_TOKEN_ENV];
const token = tokenSetting ? HostToken.parse(tokenSetting) : createHostToken();
const tokenFile = join(dataDir, HOST_TOKEN_FILE);

let stopRequested = false;
const running: { host?: RunningHost } = {};
function stop(): void {
  if (stopRequested) return;
  stopRequested = true;
  // A stop during startup is picked up once startHost returns.
  if (running.host) {
    void running.host.close().then(() => {
      rmSync(tokenFile, { force: true });
      process.exit(0);
    });
  }
}

// Register before starting, so a parent that leaves during startup is not missed.
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, stop);
process.on('disconnect', stop);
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
});
running.host = host;
writeTokenFile(tokenFile, token);
console.log(`[host] listening on ${host.url}`);
if (stopRequested) {
  stopRequested = false;
  stop();
} else if (process.connected) {
  process.send?.({ type: 'ready', url: host.url });
}
