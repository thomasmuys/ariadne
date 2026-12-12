import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ConversationRef } from '@ariadne/contracts';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CODEX_RPC,
  codexErrorText,
  codexSignInProblem,
  initializeCodex,
  type CodexAccess,
  type CodexAccount,
} from '../codex/codex.ts';
import { NO_CODEX_TEXT } from '../codex/codex-program.ts';
import { LineRpc, type LineChannel } from '../line-rpc.ts';
import { serveReplyTools, type ReplyEndpoint } from './reply-endpoint.ts';
import { openReplyTools, type ReplyTools } from './reply-tools.ts';
import { ReplyText, type Reply, type ReplyUsage } from './reply.ts';
import { modelName } from '../usage/counts.ts';
import {
  codexLimits,
  MAX_REPORTS,
  type LimitReport,
} from '../usage/limit-reports.ts';
import { codexUsage } from '../usage/reports.ts';
import type { ToolCall } from './tools.ts';
import type { Picture } from './attachments.ts';

export interface CodexReplyRequest {
  codex: CodexAccess;
  /** The workspace tools, made for this reply. */
  server: McpServer;
  system: string;
  prompt: string;
  /** Pictures that go with the prompt. */
  pictures?: readonly Picture[] | undefined;
  /** A model Codex lists; undefined for Codex's own default. */
  model?: string | undefined;
  /** The Memory pages, which the model may suggest additions to but not change. */
  memoryPageIds?: readonly string[] | undefined;
  abort: AbortController;
  /** Names the page or task a finished tool call read. */
  refOf(call: ToolCall): ConversationRef | undefined;
  onText(text: string): void;
  onStep(step: string): void;
}

/** How long a killed Codex may take to exit before its folder is removed. */
const EXIT_WAIT_MS = 2_000;

/** The MCP server name Codex knows the reply's tools by. */
const SERVER_NAME = 'ariadne';

/**
 * Codex's own tools the assistant turns off. Shell commands go with the
 * shell tool; patches stay refused by the read-only sandbox; sub-agents
 * would inherit all of this but have no use here.
 */
const FEATURES_OFF = [
  'shell_tool',
  'multi_agent',
  'goals',
  'sleep_tool',
  'apps',
  'plugins',
  'image_generation',
  'browser_use',
  'computer_use',
  'hooks',
];

/**
 * Asks Codex one question with the workspace tools, on the user's ChatGPT
 * sign-in. Codex reaches the tools as an MCP server on a loopback port of
 * this reply's own, with a token made for it; the user's own MCP servers,
 * the shell, web search, AGENTS.md files and saved sessions are left out,
 * and the sandbox is read-only. Like runs, it refuses to go on with an API
 * key or another model provider.
 */
export async function codexReply(request: CodexReplyRequest): Promise<Reply> {
  const path = await request.codex.path();
  if (!path) return { text: '', reads: [], error: NO_CODEX_TEXT };
  // Codex reads AGENTS.md from where it starts: start it where there is none.
  const folder = await mkdtemp(join(tmpdir(), 'ariadne-codex-'));
  let tools: ReplyTools | undefined;
  let endpoint: ReplyEndpoint | undefined;
  try {
    tools = await openReplyTools(request);
    endpoint = await serveReplyTools(tools);
    return await new CodexTurn(request, tools, endpoint).run(path, folder);
  } finally {
    await endpoint?.close();
    await tools?.close();
    // Windows may hold a folder a moment after the program in it exited.
    await rm(folder, {
      recursive: true,
      force: true,
      maxRetries: 5,
      retryDelay: 100,
    }).catch(() => {});
  }
}

/** One Codex app server, answering one question. */
class CodexTurn {
  readonly #request: CodexReplyRequest;
  readonly #tools: ReplyTools;
  readonly #endpoint: ReplyEndpoint;
  readonly #text = new ReplyText();
  /** The message whose words are streaming now. */
  #streaming: string | undefined;
  #wrote = false;
  #error: string | undefined;
  #usage: ReplyUsage | undefined;
  /** The plan's usage windows Codex reported while it answered. */
  /** The latest report of each window, oldest first, at most `MAX_REPORTS`. */
  readonly #limits = new Map<string, LimitReport>();
  /** The model the thread says it uses. */
  #model: string | null = null;
  /** Set once the turn ended: Codex exiting after that is no failure. */
  #over = false;
  #ended: () => void = () => {};

  constructor(
    request: CodexReplyRequest,
    tools: ReplyTools,
    endpoint: ReplyEndpoint,
  ) {
    this.#request = request;
    this.#tools = tools;
    this.#endpoint = endpoint;
  }

  async run(path: string, folder: string): Promise<Reply> {
    const { codex, abort } = this.#request;
    if (abort.signal.aborted) return this.#result();
    const channel = codex.spawn(path, { cwd: folder, env: codex.env });
    const ended = new Promise<void>((resolve) => {
      this.#ended = () => {
        this.#over = true;
        resolve();
      };
    });
    const stop = () => channel.kill();
    abort.signal.addEventListener('abort', stop, { once: true });
    try {
      const exited = channel.exited.then(({ code, stderr }) => {
        if (this.#over) return;
        const last = stderr.trim().split('\n').pop()?.trim().slice(0, 300);
        this.#error ??= `Codex stopped${code === null ? '' : ` with code ${code}`}${last ? `: ${last}` : ''}.`;
      });
      await Promise.race([
        this.#ask(channel, folder).then(() => ended),
        exited,
      ]);
    } catch (error) {
      this.#error ??= `Codex stopped: ${error instanceof Error ? error.message : String(error)}`;
    } finally {
      abort.signal.removeEventListener('abort', stop);
      // Leave nothing running once the reply is read, and let its folder go.
      channel.kill();
      await Promise.race([
        channel.exited,
        new Promise((resolve) => setTimeout(resolve, EXIT_WAIT_MS)),
      ]);
    }
    return this.#result();
  }

  /** Signs in, starts a thread with the reply's tools, and asks. */
  async #ask(channel: LineChannel, folder: string): Promise<void> {
    const server = new LineRpc(
      channel,
      {
        notification: (method, params) => this.#notified(method, params),
        request: (method) => refuse(method),
        broken: () => channel.kill(),
      },
      CODEX_RPC,
    );
    await initializeCodex(server);
    const account = await server.request<CodexAccount>('account/read', {
      refreshToken: false,
    });
    // Stop before the first request rather than use an API key.
    const problem = codexSignInProblem(account);
    if (problem) {
      this.#error = problem;
      this.#ended();
      return;
    }
    const others = await userServers(server, folder);
    const { thread, model } = await server.request<{
      thread: { id: string };
      model?: unknown;
    }>('thread/start', {
      cwd: folder,
      ephemeral: true,
      approvalPolicy: 'never',
      sandbox: 'read-only',
      developerInstructions: this.#request.system,
      ...(this.#request.model ? { model: this.#request.model } : {}),
      config: this.#config(others),
    });
    this.#model = modelName(model) ?? this.#request.model ?? null;
    await server.request('turn/start', {
      threadId: thread.id,
      input: [
        ...(this.#request.pictures ?? []).map((picture) => ({
          type: 'image',
          url: `data:${picture.mediaType};base64,${picture.data}`,
        })),
        { type: 'text', text: this.#request.prompt, text_elements: [] },
      ],
    });
  }

  /** What this thread changes of the user's Codex config. */
  #config(others: string[]): Record<string, unknown> {
    const servers: Record<string, unknown> = {};
    for (const name of others) servers[name] = { enabled: false };
    servers[SERVER_NAME] = {
      url: this.#endpoint.url,
      http_headers: { Authorization: `Bearer ${this.#endpoint.token}` },
      enabled: true,
      // Ariadne's own gate decides; Codex would otherwise refuse each call.
      default_tools_approval_mode: 'approve',
    };
    return {
      // The ChatGPT plan's own provider, whatever the user's config picks.
      model_provider: 'openai',
      mcp_servers: servers,
      features: Object.fromEntries(FEATURES_OFF.map((name) => [name, false])),
      web_search: 'disabled',
      project_doc_max_bytes: 0,
    };
  }

  #keepLimits(reports: LimitReport[]): void {
    for (const report of reports) {
      this.#limits.delete(report.window);
      this.#limits.set(report.window, report);
    }
    for (const window of [...this.#limits.keys()].slice(0, -MAX_REPORTS))
      this.#limits.delete(window);
  }

  #notified(method: string, params: unknown): void {
    const data = record(params);
    switch (method) {
      case 'item/agentMessage/delta':
        this.#delta(data);
        break;
      case 'item/completed': {
        const item = record(data['item']);
        const text = item['text'];
        if (item['type'] === 'agentMessage' && typeof text === 'string') {
          this.#text.confirm(text);
          this.#streaming = undefined;
        }
        break;
      }
      case 'turn/completed':
        this.#completed(record(data['turn']));
        break;
      case 'thread/tokenUsage/updated': {
        // What the thread spent so far: the last one counts.
        const batch = codexUsage(data, this.#model);
        if (batch && typeof data['threadId'] === 'string')
          this.#usage = { ...batch, sessionId: data['threadId'] };
        break;
      }
      case 'account/rateLimits/updated':
        this.#keepLimits(codexLimits(data));
        break;
      case 'error':
        // Codex retries some errors itself (reconnecting); only the last counts.
        if (data['willRetry'] !== true) {
          const error = record(data['error']);
          this.#error ??= codexErrorText(
            typeof error['message'] === 'string' ? error['message'] : '',
            error['codexErrorInfo'],
          );
        }
        break;
      default:
        break;
    }
  }

  #delta(data: Record<string, unknown>): void {
    const { itemId, delta } = data;
    if (typeof delta !== 'string' || !delta) return;
    // Text from a later message starts a new paragraph.
    const id = typeof itemId === 'string' ? itemId : '';
    const gap = this.#wrote && this.#streaming !== id ? '\n\n' : '';
    this.#streaming = id;
    this.#wrote = true;
    this.#text.stream(delta);
    this.#request.onText(gap + delta);
  }

  #completed(turn: Record<string, unknown>): void {
    const status = turn['status'];
    if (status === 'interrupted')
      this.#error ??= 'Codex interrupted the reply.';
    if (status === 'failed') {
      const error = record(turn['error']);
      this.#error ??= codexErrorText(
        typeof error['message'] === 'string' ? error['message'] : '',
        error['codexErrorInfo'],
      );
    }
    this.#ended();
  }

  #result(): Reply {
    const text = this.#text.value();
    const aborted = this.#request.abort.signal.aborted;
    return {
      text,
      reads: this.#tools.reads(),
      usage: this.#usage,
      limits: [...this.#limits.values()],
      error: aborted
        ? undefined
        : (this.#error ??
          (text ? undefined : 'Codex ended without an answer.')),
    };
  }
}

/**
 * The MCP servers in the user's own Codex config, which this thread turns
 * off: the assistant has only Ariadne's tools, as with Claude Code.
 */
async function userServers(server: LineRpc, folder: string): Promise<string[]> {
  let config: unknown;
  try {
    ({ config } = await server.request<{ config?: unknown }>('config/read', {
      includeLayers: false,
      cwd: folder,
    }));
  } catch {
    throw new Error(
      'it could not list its own tools. Update Codex, then ask again.',
    );
  }
  const servers = record(record(config)['mcp_servers']);
  return Object.keys(servers).filter((name) => name !== SERVER_NAME);
}

/**
 * Codex asks before a command, a patch or an MCP server's question; the
 * assistant has no one to ask, so every request is declined.
 */
function refuse(method: string): Promise<unknown> {
  if (
    method === 'item/commandExecution/requestApproval' ||
    method === 'item/fileChange/requestApproval'
  )
    return Promise.resolve({ decision: 'decline' });
  if (method === 'mcpServer/elicitation/request')
    return Promise.resolve({ action: 'decline', content: null });
  return Promise.reject(new Error(`Ariadne does not answer ${method}`));
}

const record = (value: unknown): Record<string, unknown> =>
  typeof value === 'object' && value !== null
    ? (value as Record<string, unknown>)
    : {};
