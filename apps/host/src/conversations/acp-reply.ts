import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { AssistantChoice, ConversationRef } from '@ariadne/contracts';
import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AcpAccess } from '../acp/acp-access.ts';
import { isAcpHarness, type AcpHarnessId } from '../acp/acp-agents.ts';
import {
  isAuthRequired,
  holdConfig,
  initializeAgent,
  modeName,
  outcome,
  PROTOCOL_VERSION,
  record,
} from '../acp/acp-protocol.ts';
import { sessionModel, useModel } from '../acp/acp-models.ts';
import { modelName } from '../usage/counts.ts';
import { acpUsage } from '../usage/reports.ts';
import { LineRpc, type LineChannel } from '../line-rpc.ts';
import { ariadneTool } from './acp-permission.ts';
import { serveReplyTools, type ReplyEndpoint } from './reply-endpoint.ts';
import { openReplyTools, type ReplyTools } from './reply-tools.ts';
import { MAX_REPLY_CHARS, type Reply, type ReplyUsage } from './reply.ts';
import type { ToolCall } from './tools.ts';
import type { Picture } from './attachments.ts';

export interface AcpReplyRequest {
  acp: AcpAccess;
  /** The workspace tools, made for this reply. */
  server: McpServer;
  system: string;
  prompt: string;
  /** Pictures that go with the prompt, when the agent takes pictures. */
  pictures?: readonly Picture[] | undefined;
  /** The Memory pages, which the model may suggest additions to but not change. */
  memoryPageIds?: readonly string[] | undefined;
  /** A model the agent listed; left out for its own default. */
  model?: string | undefined;
  abort: AbortController;
  /** Names the page or task a finished tool call read. */
  refOf(call: ToolCall): ConversationRef | undefined;
  onText(text: string): void;
  onStep(step: string): void;
  onTool?(call: ToolCall, failed: boolean): void;
}

/**
 * The MCP server name the agent knows the reply's tools by, new for each
 * reply: a server the user set up themselves (Ariadne's own MCP endpoint
 * is often called `ariadne`) can never pass for it.
 */
const serverName = () => `ariadne_${randomBytes(4).toString('hex')}`;

/** How much of a foreign tool's title the error quotes. */
const MAX_QUOTED_CHARS = 80;

/**
 * How long the agent may take to start and open its session. One that
 * waits for a sign-in of its own (Gemini CLI does, when its login has
 * expired) never answers.
 */
const OPEN_TIMEOUT_MS = 60_000;

/** How long a killed agent may take to exit before its folder is removed. */
const EXIT_WAIT_MS = 2_000;

/** The turn ended some other way than an answer, in words for the user. */
const STOP_WORDS: Record<string, string> = {
  max_tokens: "stopped at the model's length limit.",
  max_turn_requests: 'stopped after too many steps.',
  refusal: 'refused to answer this.',
};

/** Whether `ai` answers through one of the ACP agents. */
export function onAcpAgent(
  ai: AssistantChoice,
): ai is Extract<AssistantChoice, { provider: AcpHarnessId }> {
  return isAcpHarness(ai.provider);
}

/**
 * Asks an ACP agent (Gemini CLI, Antigravity CLI, Copilot CLI) one
 * question with the workspace tools, on the user's own sign-in. The agent
 * reaches the tools as an MCP server on a loopback port of this reply's
 * own, with a token made for it, and works in an empty folder. Where the
 * agent lets a client say so, its own tools are switched off; every
 * permission request for anything but Ariadne's tools is refused. Like
 * runs, it refuses to go on when the agent is set up to use an API key.
 */
export async function acpReply(request: AcpReplyRequest): Promise<Reply> {
  const { agent } = request.acp;
  const program = await request.acp.find();
  if (!program) return { text: '', reads: [], error: agent.notInstalled };
  // The agent works in `work`, which stays empty; `setup` holds its flags' files.
  const folder = await mkdtemp(join(tmpdir(), 'ariadne-acp-'));
  const work = join(folder, 'work');
  const setup = join(folder, 'setup');
  let tools: ReplyTools | undefined;
  let endpoint: ReplyEndpoint | undefined;
  const server = serverName();
  try {
    const problem = await agent.signInProblem?.({
      cwd: work,
      home: request.acp.home ?? homedir(),
      env: { ...request.acp.env, ...agent.extraEnv },
    });
    if (problem) return { text: '', reads: [], error: problem };
    await mkdir(work);
    await mkdir(setup);
    for (const [name, text] of Object.entries(
      agent.reply.files?.(server) ?? {},
    ))
      await writeFile(join(setup, name), text);
    tools = await openReplyTools(request);
    const names = tools.tools.map(({ name }) => name);
    // An empty list of tools would leave such an agent all of its own.
    if (agent.reply.onlyAriadneTools && names.length === 0)
      return {
        text: '',
        reads: [],
        error: `${agent.name} has no tools to use.`,
      };
    endpoint = await serveReplyTools(tools);
    const args = [...program.args, ...agent.reply.args(setup, server, names)];
    return await new AcpTurn(request, tools, endpoint, server).run(
      { command: program.command, args },
      work,
    );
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

/** The agent did not open a session in time; the message says so. */
class NotStarted extends Error {}

/** One agent process, answering one question. */
class AcpTurn {
  readonly #request: AcpReplyRequest;
  readonly #tools: ReplyTools;
  readonly #endpoint: ReplyEndpoint;
  readonly #name: string;
  /** The reply's MCP server name, and its tools' names. */
  readonly #server: string;
  readonly #names: ReadonlySet<string>;
  #text = '';
  /** Whether the agent said it takes pictures in a prompt. */
  #seesPictures = false;
  /** Ariadne's tools the agent's calls are for, by call id. */
  readonly #calls = new Map<string, string>();
  /** Set when a tool call came after text: the next text is a new paragraph. */
  #gap = false;
  #error: string | undefined;
  #sessionId: string | undefined;
  #model: string | null = null;
  /** The session's cost from the agent's last `usage_update`, if any. */
  #cost: unknown;
  #usage: ReplyUsage | undefined;
  /** The session asked in, once the question went to the agent. */
  #prompted: string | undefined;
  #signedOut = false;
  /** Set once the turn ended: the agent exiting after that is no failure. */
  #over = false;
  /** Cancels the turn and stops the agent. */
  #halt: () => void = () => {};

  constructor(
    request: AcpReplyRequest,
    tools: ReplyTools,
    endpoint: ReplyEndpoint,
    server: string,
  ) {
    this.#request = request;
    this.#tools = tools;
    this.#endpoint = endpoint;
    this.#server = server;
    this.#names = new Set(tools.tools.map(({ name }) => name));
    this.#name = request.acp.agent.name;
  }

  async run(
    program: { command: string; args: string[] },
    work: string,
  ): Promise<Reply> {
    const { acp, abort } = this.#request;
    if (abort.signal.aborted) return this.#result();
    const channel = acp.spawn(program, {
      cwd: work,
      env: { ...acp.env, ...acp.agent.extraEnv },
    });
    let rpc: LineRpc | undefined;
    const stop = () => {
      if (rpc && this.#sessionId)
        rpc.notify('session/cancel', { sessionId: this.#sessionId });
      channel.kill();
    };
    this.#halt = stop;
    abort.signal.addEventListener('abort', stop, { once: true });
    try {
      rpc = this.#connect(channel);
      const exited = channel.exited.then(({ code, stderr }) => {
        if (this.#over) return;
        const last = stderr.trim().split('\n').pop()?.trim().slice(0, 300);
        this.#error ??= `${this.#name} stopped${code === null ? '' : ` with code ${code}`}${last ? `: ${last}` : ''}.`;
      });
      await Promise.race([this.#ask(rpc, work), exited]);
    } catch (error) {
      // Refused for want of a sign-in: nothing was spent.
      this.#signedOut = isAuthRequired(error);
      this.#error ??= this.#words(error);
    } finally {
      this.#over = true;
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

  #connect(channel: LineChannel): LineRpc {
    return new LineRpc(
      channel,
      {
        notification: (method, params) => {
          if (!this.#over && method === 'session/update') this.#updated(params);
        },
        request: (method, params) => this.#asked(method, params),
        broken: () => channel.kill(),
      },
      { name: this.#name, jsonrpc: true },
    );
  }

  /** Opens a session with the reply's tools, and asks. */
  async #ask(rpc: LineRpc, work: string): Promise<void> {
    const opened = await this.#openInTime(rpc, work);
    if (!opened) return;
    const { system, prompt } = this.#request;
    // Asked: a reply that fails or is stopped from here still spent tokens.
    this.#prompted = opened;
    const answer = record(
      await rpc.request('session/prompt', {
        sessionId: opened,
        prompt: [
          { type: 'text', text: system },
          ...this.#pictureBlocks(),
          { type: 'text', text: prompt },
        ],
      }),
    );
    this.#over = true;
    this.#usage = {
      ...acpUsage(answer, this.#model, this.#cost),
      sessionId: opened,
    };
    const reason = answer['stopReason'];
    if (typeof reason === 'string' && reason !== 'end_turn')
      this.#error ??=
        reason === 'cancelled'
          ? undefined
          : `${this.#name} ${STOP_WORDS[reason] ?? `stopped (${reason.slice(0, 40)}).`}`;
  }

  /**
   * The pictures, for an agent that takes them; for one that does not, a
   * note in their place so the model does not look for them.
   */
  #pictureBlocks(): Record<string, string>[] {
    const pictures = this.#request.pictures ?? [];
    if (pictures.length === 0) return [];
    if (!this.#seesPictures)
      return [
        {
          type: 'text',
          text: `${this.#name} takes no pictures, so the pictures the user attached were left out. Say so if the question needs them.`,
        },
      ];
    return pictures.map((picture) => ({
      type: 'image',
      mimeType: picture.mediaType,
      data: picture.data,
    }));
  }

  /** Opens the session, or says why not; ends if that takes too long. */
  async #openInTime(rpc: LineRpc, work: string): Promise<string | undefined> {
    let timer: NodeJS.Timeout | undefined;
    const open = this.#open(rpc, work);
    // Once the time is up, what it does later no longer matters.
    open.catch(() => {});
    try {
      return await Promise.race([
        open,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new NotStarted(
                  `${this.#name} did not start in time. It may be waiting for you to sign in: ${this.#request.acp.agent.signIn}`,
                ),
              ),
            this.#request.acp.openTimeoutMs ?? OPEN_TIMEOUT_MS,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  async #open(rpc: LineRpc, work: string): Promise<string | undefined> {
    const init = await initializeAgent(rpc);
    if (init['protocolVersion'] !== PROTOCOL_VERSION) {
      this.#error = `${this.#name} speaks a version of the Agent Client Protocol Ariadne does not know. Update it, or Ariadne, then ask again.`;
      return undefined;
    }
    const capabilities = record(init['agentCapabilities']);
    this.#seesPictures =
      record(capabilities['promptCapabilities'])['image'] === true;
    const mcp = record(capabilities['mcpCapabilities']);
    if (mcp['http'] !== true) {
      this.#error = `${this.#name} cannot reach Ariadne's tools: it takes no MCP servers over HTTP. Update it, then ask again.`;
      return undefined;
    }
    const session = record(
      await rpc.request('session/new', {
        cwd: work,
        mcpServers: [
          {
            type: 'http',
            name: this.#server,
            url: this.#endpoint.url,
            headers: [
              {
                name: 'Authorization',
                value: `Bearer ${this.#endpoint.token}`,
              },
            ],
          },
        ],
      }),
    );
    const id = session['sessionId'];
    if (typeof id !== 'string' || !id) throw new Error('it started no session');
    this.#sessionId = id;
    // The model first: switching it must not undo the mode and settings
    // below. Agents that list no models in the pickers keep their default.
    const { model } = this.#request;
    this.#model = modelName(model ?? sessionModel(session));
    if (model !== undefined && this.#request.acp.agent.listsModels) {
      const failed = await useModel(rpc, { id, answer: session }, model);
      if (failed !== undefined) {
        this.#error = `${this.#name} could not switch to ${model}: ${failed}. Pick another model, then ask again.`;
        return undefined;
      }
    }
    if (!(await this.#asking(rpc, id, record(session['modes']))))
      return undefined;
    const held = await holdConfig(rpc, id, this.#request.acp.agent.config);
    if (held === undefined) return id;
    this.#error = `${this.#name} must ask before it acts, but ${held}. Update it or change that setting, then ask again.`;
    return undefined;
  }

  /**
   * Puts the agent in a mode that asks before its own tools act, which it
   * starts in unless the user changed its default. Answers false, with the
   * reason stored, when it cannot.
   */
  async #asking(
    rpc: LineRpc,
    sessionId: string,
    modes: Record<string, unknown>,
  ): Promise<boolean> {
    const current = modes['currentModeId'];
    const asking = this.#request.acp.agent.modes.ask;
    if (typeof current !== 'string' || asking.includes(current)) return true;
    const available = Array.isArray(modes['availableModes'])
      ? modes['availableModes'].map((mode) => record(mode)['id'])
      : [];
    const mode = asking.find((id) => available.includes(id));
    if (mode !== undefined) {
      try {
        await rpc.request('session/set_mode', { sessionId, modeId: mode });
        return true;
      } catch {
        // Said below.
      }
    }
    this.#error = `${this.#name} works in its ${modeName(current)} mode, which may not ask before it acts, and did not switch out of it. Change its default approval mode, then ask again.`;
    return false;
  }

  #updated(params: unknown): void {
    const data = record(params);
    if (data['sessionId'] !== this.#sessionId) return;
    const update = record(data['update']);
    const kind = update['sessionUpdate'];
    if (kind === 'usage_update') this.#cost = update['cost'];
    if (kind === 'tool_call' || kind === 'tool_call_update') {
      this.#toolCall(update, kind === 'tool_call');
      return;
    }
    if (kind !== 'agent_message_chunk') return;
    const content = record(update['content']);
    const text = content['text'];
    if (content['type'] !== 'text' || typeof text !== 'string' || !text) return;
    const room = MAX_REPLY_CHARS - this.#text.length;
    if (room <= 0) return;
    const words = ((this.#gap ? '\n\n' : '') + text).slice(0, room);
    this.#gap = false;
    this.#text += words;
    this.#request.onText(words);
  }

  /**
   * Watches the agent's tool calls. Not every agent asks before each of its
   * own tools, and not every one lets a client switch them off, so a call
   * to anything but Ariadne's tools stops the reply at once.
   */
  #toolCall(update: Record<string, unknown>, started: boolean): void {
    if (started && this.#text) this.#gap = true;
    // Updates name the tool again only when it changes.
    if (
      !started &&
      update['title'] === undefined &&
      update['kind'] === undefined
    )
      return;
    const tool = this.#ours(update);
    if (tool !== undefined) {
      const id = update['toolCallId'];
      if (typeof id === 'string') this.#calls.set(id, tool);
      return;
    }
    const title = update['title'];
    const named =
      typeof title === 'string' && title.trim()
        ? ` (${title.trim().slice(0, MAX_QUOTED_CHARS)})`
        : '';
    this.#error ??= `${this.#name} started one of its own tools${named}, which the assistant may not use, so Ariadne stopped it.`;
    this.#halt();
  }

  /**
   * Answers the agent's requests: a permission request is allowed only for
   * one of Ariadne's tools, whose own gate then decides; anything else the
   * agent asks is refused, since the reply has no one to ask.
   */
  #asked(method: string, params: unknown): Promise<unknown> {
    if (method !== 'session/request_permission')
      return Promise.reject(new Error(`Ariadne does not answer ${method}`));
    if (this.#over)
      return Promise.resolve({ outcome: { outcome: 'cancelled' } });
    const data = record(params);
    const toolCall = record(data['toolCall']);
    const allowed =
      this.#ours(toolCall) !== undefined || this.#announced(toolCall);
    const options = Array.isArray(data['options'])
      ? data['options'].map(record)
      : [];
    return Promise.resolve(outcome(options, allowed));
  }

  /**
   * Whether a permission request names the tool alone (Copilot CLI's do)
   * for a call the agent already announced under that tool's full name.
   * Only for an agent offered Ariadne's tools alone; a bare name with no
   * such call is never taken.
   */
  #announced(toolCall: Record<string, unknown>): boolean {
    if (!this.#request.acp.agent.reply.onlyAriadneTools) return false;
    const id = toolCall['toolCallId'];
    const title = toolCall['title'];
    return (
      typeof id === 'string' &&
      typeof title === 'string' &&
      this.#calls.get(id) === title.trim()
    );
  }

  /** Which of Ariadne's tools a call is for, or undefined. */
  #ours(toolCall: Record<string, unknown>): string | undefined {
    return ariadneTool(
      toolCall,
      this.#server,
      this.#names,
      this.#request.acp.agent.reply.onlyAriadneTools,
    );
  }

  #words(error: unknown): string {
    if (isAuthRequired(error))
      return `${this.#name} is not signed in: ${this.#request.acp.agent.signIn}`;
    if (error instanceof NotStarted) return error.message;
    const message = error instanceof Error ? error.message : String(error);
    return `${this.#name} stopped: ${message.slice(0, 300)}`;
  }

  #result(): Reply {
    const text = this.#text.trim().slice(0, MAX_REPLY_CHARS);
    const aborted = this.#request.abort.signal.aborted;
    return {
      text,
      reads: this.#tools.reads(),
      usage:
        this.#usage ??
        (this.#prompted === undefined || this.#signedOut
          ? undefined
          : // A turn the agent did not count, with the session's last cost.
            {
              ...acpUsage(undefined, this.#model, this.#cost),
              sessionId: this.#prompted,
            }),
      error: aborted
        ? undefined
        : (this.#error ??
          (text ? undefined : `${this.#name} ended without an answer.`)),
    };
  }
}
