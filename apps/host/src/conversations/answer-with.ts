import type { AssistantChoice } from '@ariadne/contracts';
import { connectionHarness } from '@ariadne/contracts';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { AcpAccess } from '../acp/acp-access.ts';
import type { AcpHarnessId } from '../acp/acp-agents.ts';
import type { AiService } from '../ai/ai.ts';
import {
  connectionEnv,
  type ConnectionFinder,
  type Env,
} from '../ai/sign-in-folder.ts';
import type { RunQuery } from '../claude-code/claude-code.ts';
import { NO_CLAUDE_TEXT } from '../claude-code/claude-program.ts';
import type { CodexAccess } from '../codex/codex.ts';
import { acpReply, onAcpAgent } from './acp-reply.ts';
import type { Picture } from './attachments.ts';
import { codexReply } from './codex-reply.ts';
import { providerReply } from './provider-reply.ts';
import { reply, type Reply } from './reply.ts';
import type { ToolCall } from './tools.ts';
import type { ConversationRef } from '@ariadne/contracts';

const REMOVED_CONNECTION_TEXT =
  'The connection picked for this conversation was removed in Settings › AI. Pick another one below.';

/** How each tool is reached: the user's own programs and sign-ins. */
export interface AnswerDeps {
  ai: Pick<AiService, 'reply'>;
  query: RunQuery;
  claudePath: () => Promise<string | undefined>;
  env: Record<string, string | undefined>;
  codex: CodexAccess;
  acp: Record<AcpHarnessId, AcpAccess>;
  connections: ConnectionFinder;
  cwd: string;
}

/** What every tool is asked the same way. */
export interface CommonRequest {
  server: McpServer;
  system: string;
  memoryPageIds: readonly string[];
  prompt: string;
  pictures: Picture[];
  abort: AbortController;
  refOf(call: ToolCall): ConversationRef | undefined;
  onText(text: string): void;
  onStep(step: string): void;
  onTool?(call: ToolCall, failed: boolean): void;
}

/**
 * One reply from the tool `ai` names: Claude Code, Codex, an ACP agent or
 * a local model, on its own sign-in or on the added connection it names.
 */
export async function answerWith(
  deps: AnswerDeps,
  ai: AssistantChoice,
  common: CommonRequest,
): Promise<Reply> {
  if (ai.provider === 'local')
    return providerReply({ ...common, ai: deps.ai, choice: ai });
  // On an added connection, the tool signs in from that connection's folder.
  const env = envOf(deps.connections, ai);
  if (env === undefined)
    return { text: '', reads: [], error: REMOVED_CONNECTION_TEXT };
  if (ai.provider === 'codex')
    return codexReply({
      ...common,
      codex: {
        ...deps.codex,
        env: { ...deps.codex.env, ...env },
      },
      model: ai.model,
    });
  if (onAcpAgent(ai)) {
    const acp = deps.acp[ai.provider];
    return acpReply({
      ...common,
      acp: { ...acp, env: { ...acp.env, ...env } },
      model: 'model' in ai ? ai.model : undefined,
    });
  }
  const claudePath = await deps.claudePath();
  if (!claudePath) return { text: '', reads: [], error: NO_CLAUDE_TEXT };
  const result = await reply({
    ...common,
    query: deps.query,
    claudePath,
    env: { ...deps.env, ...env },
    cwd: deps.cwd,
    model: ai.model,
  });
  return result.text || result.error !== undefined
    ? result
    : { ...result, error: 'Claude Code ended without an answer.' };
}

/**
 * What a reply on `ai`'s connection sets over its tool's environment;
 * undefined once that connection is removed, or when it is another tool's.
 */
function envOf(
  connections: ConnectionFinder,
  ai: AssistantChoice,
): Env | undefined {
  if (!('connection' in ai) || ai.connection === undefined) return {};
  if (connectionHarness(ai.connection) !== ai.provider) return undefined;
  return connectionEnv(connections, ai.connection);
}
