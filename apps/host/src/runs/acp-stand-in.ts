import { COPILOT_MODE } from '../acp/acp-agents.ts';
import type { AgentProgram, SpawnAgent } from '../acp/acp-program.ts';
import type { LineChannel } from '../line-rpc.ts';

/**
 * A stand-in ACP agent in tests, such as Gemini CLI started with `--acp`,
 * Antigravity CLI with `acp` or Copilot CLI with `--acp --stdio`:
 * it answers the requests a run makes the way an ACP agent does, and plays
 * a script for each prompt.
 */

type Json = Record<string, unknown>;

/** What a prompt's script can do. */
export interface PromptTools {
  /** Sends a `session/update` about the prompt's session. */
  update(update: Json): void;
  /** Asks the client for permission and waits for its answer. */
  ask(toolCall: Json, options?: Json[]): Promise<Json>;
  /** Asks the client anything, and waits for its whole answer. */
  request(method: string, params: Json): Promise<Json>;
  /** The program dies, printing `stderr`. */
  crash(code: number, stderr: string): void;
  /** Resolves once the client cancels the prompt. */
  readonly cancelled: Promise<void>;
}

/** A prompt's script; it may answer the turn's stop reason. */
export type AcpPrompt = (
  text: string,
  tools: PromptTools,
) => Promise<string | void> | string | void;

export interface FakeAcpOptions {
  protocolVersion?: number;
  /** Whether `session/new` answers that the agent is not signed in. */
  authRequired?: boolean;
  /** How it can pick up a session again. */
  resume?: 'resume' | 'load' | 'none';
  /** The ids of the modes it offers. */
  modes?: string[];
  /** The mode a session starts in; `default` when left out. */
  currentMode?: string;
  /** Modes it refuses to switch to. */
  refusedModes?: string[];
  /** Never answers `initialize`, as when it waits for a sign-in. */
  silent?: boolean;
  /** Whether it takes MCP servers over HTTP in `session/new`; it does when left out. */
  mcpHttp?: boolean;
  /** Whether it takes pictures in a prompt; it does not when left out. */
  images?: boolean;
  /** Whether it takes `additionalDirectories`; it does not when left out. */
  additionalDirectories?: boolean;
  /** What it says it is and how it signs in; Gemini CLI's when left out. */
  identity?: { agentInfo: Json; authMethods: Json[] };
  /** Its session settings (ACP config options) and their values, by id. */
  config?: Record<string, string>;
  /** Settings it refuses to change, with an error. */
  refusedConfig?: string[];
  /** Settings it says it changed, but keeps as they were. */
  stuckConfig?: string[];
  /**
   * The models a session lists, as Copilot CLI's `models` does; the one in
   * use is its `model` setting, which takes only these.
   */
  models?: Json[];
  /**
   * The model a session starts on when it switches models with
   * `session/set_model`, as Gemini CLI does, rather than a `model` setting.
   */
  setModel?: string;
  /**
   * The `usage` its `session/prompt` answers carry, by how many prompts it
   * answered (from 1): what the session spent so far. None when left out.
   */
  usage?: (prompts: number) => Json;
}

/** What Copilot CLI's `copilot --acp --stdio` says it is, its modes and settings. */
export const COPILOT: Pick<
  FakeAcpOptions,
  'identity' | 'modes' | 'currentMode' | 'config' | 'resume' | 'models'
> = {
  identity: {
    agentInfo: { name: 'Copilot', title: 'Copilot', version: '1.0.124' },
    authMethods: [{ id: 'copilot-login', name: 'Log in with Copilot CLI' }],
  },
  modes: ['agent', 'plan', 'autopilot'].map((mode) => COPILOT_MODE + mode),
  currentMode: `${COPILOT_MODE}agent`,
  config: { model: 'auto', allow_all: 'off' },
  resume: 'load',
  models: [
    { modelId: 'auto', name: 'Auto', description: 'Let Copilot pick' },
    {
      modelId: 'claude-sonnet-4.6',
      name: 'Claude Sonnet 4.6',
      _meta: { copilotUsage: '1x', copilotEnablement: 'enabled' },
    },
    {
      modelId: 'gpt-5.4',
      name: 'GPT-5.4',
      _meta: { copilotUsage: '1x', copilotEnablement: 'enabled' },
    },
  ],
};

/** What Antigravity CLI's `agy acp` says it is, its sign-ins and modes. */
export const ANTIGRAVITY: Pick<FakeAcpOptions, 'identity' | 'modes'> = {
  identity: {
    agentInfo: { name: 'Antigravity ACP Server', version: '1.5.28' },
    authMethods: [
      { id: 'oauth-personal', name: 'Log in with Google' },
      { id: 'oauth-business', name: 'Log in with Gemini Enterprise' },
      { id: 'gemini-api-key', name: 'Gemini API key' },
      { id: 'agent-platform', name: 'Gemini Enterprise Agent Platform' },
    ],
  },
  modes: ['default', 'accept-edits', 'auto', 'plan'],
};

/** The options Gemini CLI offers with each permission request. */
const PERMISSION_OPTIONS: Json[] = [
  { optionId: 'proceed_always', name: 'Allow always', kind: 'allow_always' },
  { optionId: 'proceed_once', name: 'Allow', kind: 'allow_once' },
  { optionId: 'cancel', name: 'Reject', kind: 'reject_once' },
];

/** The agent says `text`, in chunks. */
export function says(tools: PromptTools, text: string, messageId?: string) {
  const half = Math.ceil(text.length / 2);
  for (const part of [text.slice(0, half), text.slice(half)])
    tools.update({
      sessionUpdate: 'agent_message_chunk',
      content: { type: 'text', text: part },
      ...(messageId ? { messageId } : {}),
    });
}

/** A command started, asked about, and run or not. */
export async function shell(
  tools: PromptTools,
  command: string,
  output: string,
): Promise<Json> {
  const call = {
    toolCallId: `shell-${command}`,
    title: command,
    kind: 'execute',
    status: 'pending',
    rawInput: { command },
  };
  tools.update({ sessionUpdate: 'tool_call', ...call });
  const answer = await tools.ask(call);
  const allowed = (answer['outcome'] as Json)['optionId'] === 'proceed_once';
  tools.update({
    sessionUpdate: 'tool_call_update',
    toolCallId: call.toolCallId,
    status: allowed ? 'completed' : 'failed',
    content: [
      {
        type: 'content',
        content: { type: 'text', text: allowed ? output : 'Declined.' },
      },
    ],
  });
  return answer;
}

/** What the stand-in answers to `initialize`. */
function initialized(options: FakeAcpOptions): Json {
  return {
    protocolVersion: options.protocolVersion ?? 1,
    agentCapabilities: {
      loadSession: options.resume === 'load',
      sessionCapabilities: {
        ...(options.resume === 'resume' || options.resume === undefined
          ? { resume: {} }
          : {}),
        ...(options.additionalDirectories ? { additionalDirectories: {} } : {}),
      },
      mcpCapabilities: { http: options.mcpHttp ?? true, sse: false },
      promptCapabilities: { image: options.images ?? false },
    },
    ...(options.identity ?? {
      authMethods: [
        { id: 'oauth-personal', name: 'Log in with Google' },
        { id: 'gemini-api-key', name: 'Use Gemini API key' },
      ],
      agentInfo: { name: 'gemini-cli', version: '0.40.0' },
    }),
  };
}

/** One stand-in agent process. */
/** An error answer with a JSON-RPC code. */
function refuse(code: number, text: string): Error {
  return Object.assign(new Error(text), { code });
}

class FakeProcess {
  readonly exited: Promise<{ code: number | null; stderr: string }>;
  #listener: (line: string) => void = () => {};
  #exit: (value: { code: number | null; stderr: string }) => void = () => {};
  #open = true;
  readonly #waiting = new Map<number, (message: Json) => void>();
  #asked = 0;
  #prompts = 0;
  #cancel: () => void = () => {};
  /** The session's settings, as changed. */
  readonly #config: Record<string, string>;
  /** The model in use, for an agent that switches with `session/set_model`. */
  #current: string | undefined;

  readonly prompt: AcpPrompt;
  readonly options: FakeAcpOptions;
  readonly requests: { method: string; params: Json }[];
  readonly sessions: { next: number };

  constructor(
    prompt: AcpPrompt,
    options: FakeAcpOptions,
    requests: { method: string; params: Json }[],
    sessions: { next: number },
  ) {
    this.prompt = prompt;
    this.options = options;
    this.requests = requests;
    this.sessions = sessions;
    this.#config = { ...options.config };
    this.#current = options.setModel;
    this.exited = new Promise((resolve) => (this.#exit = resolve));
  }

  listen(listener: (line: string) => void): void {
    this.#listener = listener;
  }

  /** Sends a message later, as a real process would. */
  out(message: Json): void {
    if (this.#open)
      setImmediate(
        () =>
          this.#open &&
          this.#listener(JSON.stringify({ jsonrpc: '2.0', ...message })),
      );
  }

  finish(code: number | null, stderr = ''): void {
    if (!this.#open) return;
    this.#open = false;
    this.#exit({ code, stderr });
  }

  /** Ends once its input is closed, a moment later, as a real one does. */
  close(): void {
    setTimeout(() => this.finish(0), 5);
  }

  receive(line: string): void {
    if (!this.#open) return;
    const message = JSON.parse(line) as Json;
    const { id, method } = message as { id?: number; method?: string };
    const params = (message['params'] ?? {}) as Json;
    if (method === undefined) {
      if (id !== undefined) this.#waiting.get(id)?.(message);
      return;
    }
    this.requests.push({ method, params });
    if (method === 'session/cancel') {
      this.#cancel();
      return;
    }
    if (id === undefined) return;
    if (method === 'initialize' && this.options.silent) return;
    if (method === 'session/prompt') {
      void this.#play(id, params);
      return;
    }
    const answer = this.#answer(method, params);
    this.out(
      answer instanceof Error
        ? {
            id,
            error: {
              code: (answer as Error & { code: number }).code,
              message: answer.message,
            },
          }
        : { id, result: answer },
    );
  }

  #answer(method: string, params: Json): Json | Error {
    const { options } = this;
    const modes = options.modes && {
      currentModeId: options.currentMode ?? 'default',
      availableModes: options.modes.map((id) => ({ id, name: id })),
    };
    const configOptions = () => this.#configOptions();
    switch (method) {
      case 'initialize':
        return initialized(options);
      case 'session/new':
        if (options.authRequired)
          return refuse(-32000, 'Authentication required');
        return {
          sessionId: `session-${++this.sessions.next}`,
          modes,
          ...this.#models(),
          configOptions: configOptions(),
        };
      case 'session/resume':
        return { modes, ...this.#models(), configOptions: configOptions() };
      case 'session/load':
        // Replays the history before it answers.
        this.out({
          method: 'session/update',
          params: {
            sessionId: params['sessionId'],
            update: {
              sessionUpdate: 'agent_message_chunk',
              content: { type: 'text', text: 'An old message' },
            },
          },
        });
        return { modes, ...this.#models(), configOptions: configOptions() };
      case 'session/set_config_option':
        return this.#setConfig(params);
      case 'session/set_model':
        if (this.#current === undefined)
          return refuse(-32601, 'Method not found');
        this.#current = String(params['modelId']);
        return {};
      case 'session/set_mode':
        return options.refusedModes?.includes(String(params['modeId']))
          ? refuse(-32603, 'Internal error')
          : {};
      default:
        return refuse(-32601, 'Method not found');
    }
  }

  /** Its session settings as ACP lists them, or undefined with none. */
  #configOptions(): Json[] | undefined {
    return Object.keys(this.#config).length === 0
      ? undefined
      : Object.entries(this.#config).map(([id, currentValue]) => ({
          type: 'select',
          id,
          currentValue,
        }));
  }

  /** Its models and the one in use, as Copilot CLI lists them; none without. */
  #models(): Json {
    const { models } = this.options;
    return models
      ? {
          models: {
            availableModels: models,
            currentModelId: this.#config['model'] ?? this.#current,
          },
        }
      : {};
  }

  #setConfig(params: Json): Json | Error {
    const { options } = this;
    const id = String(params['configId']);
    if (
      id === 'model' &&
      options.models &&
      !options.models.some((model) => model['modelId'] === params['value'])
    )
      return refuse(
        -32602,
        `Invalid modelId '${String(params['value'])}': not one of this session's models.`,
      );
    if (options.refusedConfig?.includes(id))
      return refuse(-32603, 'Permission mode change was blocked by policy.');
    if (!(id in this.#config)) return refuse(-32601, 'Method not found');
    if (!options.stuckConfig?.includes(id))
      this.#config[id] = String(params['value']);
    return { configOptions: this.#configOptions() };
  }

  #request(method: string, params: Json): Promise<Json> {
    return new Promise((resolve) => {
      const id = 1000 + this.#asked++;
      this.#waiting.set(id, resolve);
      this.out({ method, id, params });
    });
  }

  async #play(id: number, params: Json): Promise<void> {
    const sessionId = String(params['sessionId']);
    const prompt = params['prompt'] as { text: string }[];
    const cancelled = new Promise<void>((resolve) => (this.#cancel = resolve));
    const state = { cancelled: false };
    void cancelled.then(() => (state.cancelled = true));
    const stopReason = await this.prompt(prompt.at(-1)?.text ?? '', {
      update: (update) =>
        this.out({ method: 'session/update', params: { sessionId, update } }),
      ask: (toolCall, options = PERMISSION_OPTIONS) =>
        this.#request('session/request_permission', {
          sessionId,
          toolCall,
          options,
        }).then((message) => message['result'] as Json),
      request: (method, params) => this.#request(method, params),
      crash: (code, stderr) => this.finish(code, stderr),
      cancelled,
    });
    const usage = this.options.usage?.(++this.#prompts);
    this.out({
      id,
      result: {
        stopReason: state.cancelled ? 'cancelled' : (stopReason ?? 'end_turn'),
        ...(usage ? { usage } : {}),
      },
    });
  }
}

/** A stand-in ACP agent; `spawn` starts one process of it per call. */
export function fakeAcp(prompt: AcpPrompt, options: FakeAcpOptions = {}) {
  const requests: { method: string; params: Json }[] = [];
  const sessions = { next: 0 };
  const started: { program: AgentProgram; env: Json }[] = [];
  let killed = 0;
  const spawn: SpawnAgent = (program, { env }) => {
    started.push({ program, env });
    const fake = new FakeProcess(prompt, options, requests, sessions);
    const channel: LineChannel = {
      write: (line) => fake.receive(line),
      onLine: (listener) => fake.listen(listener),
      exited: fake.exited,
      close: () => fake.close(),
      kill: () => {
        killed += 1;
        fake.finish(null);
      },
    };
    return channel;
  };
  return {
    spawn,
    find: () =>
      Promise.resolve<AgentProgram>({ command: '/found/node', args: ['g.js'] }),
    requests,
    started,
    /** The requests made with `method`, in order. */
    sent: (method: string) =>
      requests.filter((request) => request.method === method),
    get killed() {
      return killed;
    },
  };
}
