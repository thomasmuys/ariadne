import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ConversationRef } from '@ariadne/contracts';
import { z } from 'zod';
import { offered, ToolGate, TOOLS, toolStep, type ToolCall } from './tools.ts';

/**
 * Most tool calls in one reply. Claude Code and providers stop after
 * `TOOLS.maxTurns` model turns; a program that keeps its own loop (Codex)
 * is stopped here instead, at a few calls per turn.
 */
export const MAX_CALLS = TOOLS.maxTurns * 4;

/**
 * The assistant's workspace tools for one reply, for a model that calls
 * them some other way than Claude Code's in-process server: a provider on
 * the AI SDK, or Codex over a loopback endpoint. Every call goes through
 * the reply's own MCP server, so the `ToolHook` records each change for
 * undo, and through `ToolGate`, which caps them the same for every model.
 */

export interface ReplyToolsRequest {
  /** The workspace tools, made for this reply. */
  server: McpServer;
  /** The Memory pages, which the model may suggest additions to but not change. */
  memoryPageIds?: readonly string[] | undefined;
  /** Names the page or task a finished tool call read. */
  refOf(call: ToolCall): ConversationRef | undefined;
  onStep(step: string): void;
  onTool?(call: ToolCall, failed: boolean): void;
}

/** A tool the model is offered: its name, words and input schema. */
interface OfferedTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

/** What a tool answered: text, which may say it failed. */
interface ToolAnswer {
  text: string;
  isError: boolean;
}

export interface ReplyTools {
  readonly tools: readonly OfferedTool[];
  /** Calls tool `name` if the gate allows it; a refusal is an error answer. */
  call(name: string, input: unknown, signal?: AbortSignal): Promise<ToolAnswer>;
  /** The pages and tasks the calls so far read. */
  reads(): ConversationRef[];
  /** Closes the reply's server too. */
  close(): Promise<void>;
}

/** What the workspace tools answer, as far as a reply reads it. */
const ToolResult = z.object({
  content: z
    .array(z.looseObject({ type: z.string(), text: z.string().optional() }))
    .default([]),
  isError: z.boolean().optional(),
});

/** Connects to the reply's server and lists the tools the assistant offers. */
export async function openReplyTools(
  request: ReplyToolsRequest,
): Promise<ReplyTools> {
  const client = new Client({ name: 'ariadne-assistant', version: '1.0.0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await request.server.connect(serverSide);
  try {
    await client.connect(clientSide);
    const { tools: listed } = await client.listTools();
    const tools = listed
      .filter(({ name }) => offered(name))
      .map((tool) => ({
        name: tool.name,
        description: tool.description ?? tool.title ?? tool.name,
        inputSchema: withoutMeta(tool.inputSchema),
      }));
    return replyTools(client, tools, request);
  } catch (error) {
    // Closes the server's side too.
    await client.close();
    throw error;
  }
}

function replyTools(
  client: Client,
  tools: OfferedTool[],
  request: ReplyToolsRequest,
): ReplyTools {
  const gate = new ToolGate(request.memoryPageIds);
  const reads = new Map<string, ConversationRef>();
  const names = new Set(tools.map(({ name }) => name));
  let calls = 0;
  return {
    tools,
    async call(name, input, signal) {
      if (!names.has(name)) return { text: `No tool ${name}.`, isError: true };
      if (++calls > MAX_CALLS)
        return {
          text: 'That is the most tool calls one reply may make. Answer with what you have.',
          isError: true,
        };
      const refusal = gate.refusal(name, input);
      const call = { name, input };
      if (refusal !== undefined) {
        request.onTool?.(call, true);
        return { text: refusal, isError: true };
      }
      const step = toolStep(call);
      if (step) request.onStep(step);
      let result;
      try {
        result = ToolResult.parse(
          await client.callTool(
            { name, arguments: argumentsOf(input) },
            undefined,
            signal ? { signal } : {},
          ),
        );
      } catch (error) {
        request.onTool?.(call, true);
        throw error;
      }
      request.onTool?.(call, result.isError === true);
      const text = result.content
        .flatMap((part) => (part.type === 'text' ? [part.text ?? ''] : []))
        .join('\n');
      if (result.isError) return { text, isError: true };
      const ref = request.refOf(call);
      if (ref) reads.set(`${ref.kind}:${ref.id}`, ref);
      return { text, isError: false };
    },
    reads: () => [...reads.values()],
    close: () => client.close(),
  };
}

/**
 * A tool's input schema without `$schema`, which the MCP server adds and
 * which Gemini's function declarations have no use for.
 */
function withoutMeta(schema: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...schema };
  delete rest['$schema'];
  return rest;
}

/** A tool's input as MCP arguments; the server checks it against the tool's schema. */
function argumentsOf(input: unknown): Record<string, unknown> {
  return typeof input === 'object' && input !== null && !Array.isArray(input)
    ? (input as Record<string, unknown>)
    : {};
}
