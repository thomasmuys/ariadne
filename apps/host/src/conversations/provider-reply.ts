import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { AiChoice, ConversationRef } from '@ariadne/contracts';
import { dynamicTool, jsonSchema, type JSONSchema7, type ToolSet } from 'ai';
import type { AiService } from '../ai/ai.ts';
import { MAX_REPLY_CHARS, type Reply } from './reply.ts';
import { openReplyTools, type ReplyTools } from './reply-tools.ts';
import { TOOLS, type ToolCall } from './tools.ts';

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
  /** The Memory pages, which the model may suggest additions to but not change. */
  memoryPageIds?: readonly string[] | undefined;
  abort: AbortController;
  /** Names the page or task a finished tool call read. */
  refOf(call: ToolCall): ConversationRef | undefined;
  onText(text: string): void;
  onStep(step: string): void;
  onTool?(call: ToolCall, failed: boolean): void;
}

/**
 * Asks a local model from Settings > AI one question with the same workspace
 * tools Claude Code gets (see `reply-tools.ts`).
 */
export async function providerReply(
  request: ProviderReplyRequest,
): Promise<Reply> {
  const tools = await openReplyTools(request);
  try {
    let note = '';
    const answer = await request.ai.reply(request.choice, {
      instructions: request.system,
      prompt: request.prompt,
      tools: toolSet(tools),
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
      reads: tools.reads(),
      usage: { ...answer.usage, sessionId: null },
      error:
        answer.error ??
        (text || request.abort.signal.aborted
          ? undefined
          : 'The model ended without an answer.'),
    };
  } finally {
    await tools.close();
  }
}

/** The reply's tools, as tools any provider on the AI SDK can call. */
function toolSet(tools: ReplyTools): ToolSet {
  const set: ToolSet = {};
  for (const { name, description, inputSchema } of tools.tools) {
    set[name] = dynamicTool({
      description,
      inputSchema: jsonSchema(inputSchema as JSONSchema7),
      execute: async (input, { abortSignal }) => {
        const answer = await tools.call(name, input, abortSignal);
        return answer.isError ? `Error: ${answer.text}` : answer.text;
      },
    });
  }
  return set;
}
