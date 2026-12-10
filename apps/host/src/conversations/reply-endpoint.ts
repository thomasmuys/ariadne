import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { randomBytes } from 'node:crypto';
import { startMcpHttp } from '../mcp-http.ts';
import type { ReplyTools } from './reply-tools.ts';

/** Where an agent program reaches one reply's tools. */
export interface ReplyEndpoint {
  url: string;
  /** Good for this reply only; sent as a bearer token. */
  token: string;
  close(): Promise<void>;
}

/**
 * Serves one reply's tools over MCP on a loopback port of its own, for an
 * agent program that reaches MCP servers over HTTP (Codex, ACP agents). The
 * token is made for this reply and dies with the endpoint, and every call
 * goes through `ReplyTools`, so the gate and undo work as for Claude Code.
 */
export async function serveReplyTools(
  tools: ReplyTools,
): Promise<ReplyEndpoint> {
  const token = randomBytes(32).toString('base64url');
  const running = await startMcpHttp({
    port: 0,
    token,
    server: () => replyServer(tools),
  });
  return { url: running.url, token, close: () => running.close() };
}

/**
 * An MCP server that lists the reply's tools and calls them through it.
 * The tools come with JSON schemas, not zod ones, so it answers the two
 * requests itself instead of registering each tool.
 */
function replyServer(tools: ReplyTools): McpServer {
  const mcp = new McpServer(
    { name: 'ariadne', version: '1.0.0' },
    { capabilities: { tools: {} } },
  );
  const { server } = mcp;
  server.setRequestHandler(ListToolsRequestSchema, () => ({
    tools: tools.tools.map(({ name, description, inputSchema }) => ({
      name,
      description,
      inputSchema: { ...inputSchema, type: 'object' as const },
    })),
  }));
  server.setRequestHandler(CallToolRequestSchema, async (request, extra) => {
    const answer = await tools.call(
      request.params.name,
      request.params.arguments ?? {},
      extra.signal,
    );
    return {
      content: [{ type: 'text' as const, text: answer.text }],
      ...(answer.isError ? { isError: true } : {}),
    };
  });
  return mcp;
}
