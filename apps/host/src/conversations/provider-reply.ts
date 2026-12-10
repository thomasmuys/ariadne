import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { AiChoice, ConversationRef } from '@ariadne/contracts';
import { dynamicTool, jsonSchema, type JSONSchema7, type ToolSet } from 'ai';
import { z } from 'zod';
import type { AiService } from '../ai/ai.ts';
import { MAX_REPLY_CHARS, type Reply } from './reply.ts';
import { offered, ToolGate, TOOLS, toolStep, type ToolCall } from './tools.ts';

/** Said before a reply from a model that refused the workspace tools. */
export const NO_TOOLS_TEXT =
  "*This model can't use Ariadne's tools, so it answered without looking at or changing your workspace.*\n\n";

export interface ProviderReplyRequest {
  ai: Pick<AiService, 'reply'>;
  choice: AiChoice;
  /** The workspace tools, made for this reply. */
  server: McpServer;
  system: string;
  prompt: string;
  /** The Memory page, which the model may suggest additions to but not change. */
  memoryPageId?: string | undefined;
  abort: AbortController;
  /** Names the page or task a finished tool call read. */
  refOf(call: ToolCall): ConversationRef | undefined;
  onText(text: string): void;
  onStep(step: string): void;
}

/**
 * Asks a local model from Settings > AI one question with the same workspace
 * tools Claude Code gets: the reply's own MCP server, called in process,
 * so every change is recorded for undo the same way, and `ToolGate` caps
 * them the same way.
 */
export async function providerReply(
  request: ProviderReplyRequest,
): Promise<Reply> {
  const client = new Client({ name: 'ariadne-assistant', version: '1.0.0' });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await request.server.connect(serverSide);
  try {
    await client.connect(clientSide);
    const reads = new Map<string, ConversationRef>();
    const tools = await workspaceTools(client, request, (ref) =>
      reads.set(`${ref.kind}:${ref.id}`, ref),
    );
    let note = '';
    const answer = await request.ai.reply(request.choice, {
      instructions: request.system,
      prompt: request.prompt,
      tools,
      maxSteps: TOOLS.maxTurns,
      signal: request.abort.signal,
      onText: (text) => request.onText(text),
      onNoTools: () => {
        note = NO_TOOLS_TEXT;
        request.onText(note);
      },
    });
    const text = answer.text.trim();
    return {
      text: text ? `${note}${text}`.slice(0, MAX_REPLY_CHARS) : '',
      reads: [...reads.values()],
      error:
        answer.error ??
        (text || request.abort.signal.aborted
          ? undefined
          : 'The model ended without an answer.'),
    };
  } finally {
    // Closes the server's side too.
    await client.close();
  }
}

/** What the workspace tools answer: text, which may say it failed. */
const ToolResult = z.object({
  content: z
    .array(z.looseObject({ type: z.string(), text: z.string().optional() }))
    .default([]),
  isError: z.boolean().optional(),
});

/** The assistant's tools on `client`, as tools any provider can call. */
async function workspaceTools(
  client: Client,
  request: ProviderReplyRequest,
  read: (ref: ConversationRef) => void,
): Promise<ToolSet> {
  const gate = new ToolGate(request.memoryPageId);
  const { tools } = await client.listTools();
  const set: ToolSet = {};
  for (const listed of tools) {
    const { name } = listed;
    if (!offered(name)) continue;
    set[name] = dynamicTool({
      description: listed.description ?? listed.title ?? name,
      inputSchema: jsonSchema(withoutMeta(listed.inputSchema)),
      execute: async (input, { abortSignal }) => {
        const refusal = gate.refusal(name, input);
        if (refusal !== undefined) return `Error: ${refusal}`;
        const call = { name, input };
        const step = toolStep(call);
        if (step) request.onStep(step);
        const result = ToolResult.parse(
          await client.callTool(
            { name, arguments: argumentsOf(input) },
            undefined,
            abortSignal ? { signal: abortSignal } : {},
          ),
        );
        const text = result.content
          .flatMap((part) => (part.type === 'text' ? [part.text ?? ''] : []))
          .join('\n');
        if (result.isError) return `Error: ${text}`;
        const ref = request.refOf(call);
        if (ref) read(ref);
        return text;
      },
    });
  }
  return set;
}

/**
 * A tool's input schema without `$schema`, which the MCP server adds and
 * which Gemini's function declarations have no use for.
 */
function withoutMeta(schema: Record<string, unknown>): JSONSchema7 {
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
