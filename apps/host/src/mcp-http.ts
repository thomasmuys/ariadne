import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import type { AgentCaller } from './agent-keys.ts';
import { tokensMatch } from './token.ts';

/** Largest request body an agent may send. */
const MAX_BODY_BYTES = 4 * 1024 * 1024;

export interface McpHttpOptions {
  /** 0 picks a free port. */
  port: number;
  /** The token, or a function that reads it once the port is bound. */
  token: string | (() => string);
  /**
   * A fresh server for each request: every call stands alone. Gets the run
   * a request came from when it came with one of `keys`.
   */
  server: (caller?: AgentCaller) => McpServer;
  /** Runs' own keys, accepted beside the token. */
  keys?: { find(offered: string): AgentCaller | undefined };
  /** Runs for each allowed request; what it returns runs when it closes. */
  begin?: () => (() => void) | undefined;
}

export interface RunningMcp {
  url: string;
  close(): Promise<void>;
}

/**
 * Serves MCP over streamable HTTP on 127.0.0.1, at `/mcp`. Every request
 * carries the token as a bearer header. Browsers are refused: they send an
 * Origin header, agents do not, and a page could otherwise reach localhost
 * or rebind a name to it.
 */
export async function startMcpHttp({
  port,
  token: tokenSource,
  server: serverFor,
  keys,
  begin,
}: McpHttpOptions): Promise<RunningMcp> {
  let token = '';
  let allowedHosts = new Set<string>();
  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname;
    if (path !== '/mcp') return reply(res, 404, 'Not found');
    if (req.headers.origin !== undefined) return reply(res, 403, 'Forbidden');
    if (!allowedHosts.has(req.headers.host ?? ''))
      return reply(res, 403, 'Forbidden');
    const offered = bearerOf(req);
    const caller = offered ? keys?.find(offered) : undefined;
    if (!caller && (!token || !tokensMatch(offered, token))) {
      res.setHeader('WWW-Authenticate', 'Bearer');
      return reply(res, 401, 'Unauthorized');
    }
    // Stateless: there is nothing to stream back or close.
    if (req.method !== 'POST') return reply(res, 405, 'Method not allowed');
    const end = begin?.();
    if (end) res.once('close', end);

    const body = await readJson(req);
    if (body === undefined) return reply(res, 400, 'Bad request');

    const mcp = serverFor(caller);
    // No session id generator: stateless mode.
    const transport = new StreamableHTTPServerTransport({
      enableJsonResponse: true,
    });
    res.on('close', () => {
      void transport.close();
      void mcp.close();
    });
    await mcp.connect(transport);
    await transport.handleRequest(req, res, body);
  };
  const server = createServer((req, res) => {
    handle(req, res).catch((error: unknown) => {
      console.error('[mcp] request failed', error);
      if (!res.headersSent) reply(res, 500, 'Internal error');
      else res.end();
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  try {
    token = typeof tokenSource === 'function' ? tokenSource() : tokenSource;
  } catch (error) {
    await closeServer(server);
    throw error;
  }
  const actual = (server.address() as AddressInfo).port;
  allowedHosts = new Set([`127.0.0.1:${actual}`, `localhost:${actual}`]);
  return {
    url: `http://127.0.0.1:${actual}/mcp`,
    close: () => closeServer(server),
  };
}

/** The bearer token a request offers; empty for none. */
function bearerOf(req: IncomingMessage): string {
  const auth = req.headers.authorization ?? '';
  const scheme = /^bearer\s+/i.exec(auth);
  return scheme ? auth.slice(scheme[0].length).trim() : '';
}

function reply(res: ServerResponse, status: number, message: string): void {
  res.writeHead(status, { 'content-type': 'text/plain' }).end(message);
}

function closeServer(server: Server): Promise<void> {
  server.closeAllConnections();
  return new Promise((resolve) => server.close(() => resolve()));
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) return undefined;
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
}
