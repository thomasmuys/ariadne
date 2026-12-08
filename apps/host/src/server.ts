import { DEFAULT_HOST_PORT } from '@ariadne/contracts';
import type { AddressInfo } from 'node:net';
import { WebSocketServer, type WebSocket } from 'ws';
import { openDatabase } from './db/index.ts';
import { health } from './health.ts';
import { handleRpcMessage, type RpcHandlers } from './rpc.ts';

/** Largest message a client may send, in bytes. */
const MAX_MESSAGE_BYTES = 1024 * 1024;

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
}

export interface RunningHost {
  /** The `ws://` address clients connect to. */
  url: string;
  port: number;
  /** Stops accepting connections, closes open ones and closes the database. */
  close(): Promise<void>;
}

/** Opens the database, runs migrations and starts the RPC server on localhost. */
export async function startHost(options: HostOptions): Promise<RunningHost> {
  const startedAt = new Date();
  const database = openDatabase(options.databasePath);
  const allowedOrigins = new Set(options.allowedOrigins ?? []);

  const handlers: RpcHandlers = {
    health: () => health(startedAt),
  };

  let wss: WebSocketServer;
  try {
    wss = await listen(options.port ?? DEFAULT_HOST_PORT, allowedOrigins);
  } catch (error) {
    database.close();
    throw error;
  }

  wss.on('connection', (socket: WebSocket) => {
    socket.on('message', (data, isBinary) => {
      if (isBinary) {
        socket.close(1003, 'Binary messages are not supported');
        return;
      }
      void handleRpcMessage(data.toString(), handlers).then((response) => {
        if (socket.readyState === socket.OPEN) {
          socket.send(JSON.stringify(response));
        }
      });
    });
  });

  const port = (wss.address() as AddressInfo).port;
  let closing: Promise<void> | undefined;

  return {
    url: `ws://127.0.0.1:${port}`,
    port,
    close() {
      closing ??= new Promise<void>((resolve) => {
        for (const client of wss.clients)
          client.close(1001, 'Host shutting down');
        const timer = setTimeout(() => {
          for (const client of wss.clients) client.terminate();
        }, 1000);
        wss.close(() => {
          clearTimeout(timer);
          database.close();
          resolve();
        });
      });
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
