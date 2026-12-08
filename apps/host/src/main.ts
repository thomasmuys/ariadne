import { homedir } from 'node:os';
import { join } from 'node:path';
import { startHost } from './server.ts';

/**
 * Starts the host as a standalone process and stops it cleanly on a signal.
 * When started by a parent with an IPC channel (the desktop app), it also
 * reports `{ type: 'ready', url }`, and shuts down on a `{ type: 'shutdown' }`
 * message or when the parent goes away, since Windows has no SIGTERM.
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

const host = await startHost({
  databasePath: join(dataDir, 'workspace.sqlite'),
  ...(port === undefined ? {} : { port }),
});
console.log(`[host] listening on ${host.url}`);
process.send?.({ type: 'ready', url: host.url });

let stopping = false;
function stop(): void {
  if (stopping) return;
  stopping = true;
  void host.close().then(() => process.exit(0));
}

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
