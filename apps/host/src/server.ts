import { DEFAULT_HOST_PORT } from '@ariadne/contracts';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { openDatabase, type OpenedDatabase } from './db/index.ts';
import { health } from './health.ts';
import { handleRpcMessage, type RpcHandlers } from './rpc.ts';

/** Largest message a client may send, in bytes. */
const MAX_MESSAGE_BYTES = 1024 * 1024;

/** How long shutdown waits for clients and in-flight calls before forcing. */
const SHUTDOWN_GRACE_MS = 1000;

export interface HostOptions {
  /** Path of the workspace SQLite file, or `:memory:`. */
  databasePath: string;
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
}

export interface RunningHost {
  /** The `ws://` address clients connect to. */
  url: string;
  port: number;
  /** Stops accepting connections, closes open ones and closes the database. */
  close(): Promise<void>;
}

/**
 * Starts the RPC server on localhost, then opens the database and runs migrations.
 * Binding first makes the port a single-instance lock: a second host on the
 * same port fails before it touches the database.
 */
export async function startHost(options: HostOptions): Promise<RunningHost> {
  const startedAt = new Date();
  const allowedOrigins = new Set(options.allowedOrigins ?? []);
  const wss = await listen(options.port ?? DEFAULT_HOST_PORT, allowedOrigins);

  let database: OpenedDatabase;
  try {
    database = openDatabase(
      options.databasePath,
      options.migrationsFolder === undefined
        ? {}
        : { migrationsFolder: options.migrationsFolder },
    );
  } catch (error) {
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    throw error;
  }

  const handlers: RpcHandlers = {
    health: () => health(startedAt),
  };
  const pending = new Set<Promise<void>>();

  wss.on('error', (error) => console.error('[host] server error', error));
  wss.on('connection', (socket: WebSocket) => {
    socket.on('error', (error) =>
      console.warn('[host] connection error', error.message),
    );
    socket.on('message', (data, isBinary) => {
      if (isBinary) {
        socket.close(1003, 'Binary messages are not supported');
        return;
      }
      const call = handleRpcMessage(data.toString(), handlers).then(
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

  const port = (wss.address() as AddressInfo).port;
  let closing: Promise<void> | undefined;

  return {
    url: `ws://127.0.0.1:${port}`,
    port,
    close() {
      closing ??= (async () => {
        for (const client of wss.clients) {
          client.close(1001, 'Host shutting down');
        }
        const timer = setTimeout(() => {
          for (const client of wss.clients) client.terminate();
        }, SHUTDOWN_GRACE_MS);
        await new Promise<void>((resolve) => wss.close(() => resolve()));
        clearTimeout(timer);
        let graceTimer: NodeJS.Timeout | undefined;
        await Promise.race([
          Promise.allSettled(pending),
          new Promise((resolve) => {
            graceTimer = setTimeout(resolve, SHUTDOWN_GRACE_MS);
          }),
        ]);
        clearTimeout(graceTimer);
        // Calls still running after the grace period will see a closed database.
        database.close();
      })();
      return closing;
    },
  };
}

function listen(
  port: number,
  allowedOrigins: ReadonlySet<string>,
): Promise<WebSocketServer> {
  return new Promise((resolve, reject) => {
    const wss = new WebSocketServer({
      host: '127.0.0.1',
      port,
      maxPayload: MAX_MESSAGE_BYTES,
      verifyClient: ({ origin }: { origin?: string }) =>
        origin === undefined || allowedOrigins.has(origin),
    });
    wss.once('listening', () => {
      wss.off('error', reject);
      resolve(wss);
    });
    wss.once('error', reject);
  });
}
