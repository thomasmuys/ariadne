import {
  MAX_MODEL_LABEL_CHARS,
  MAX_RUN_MODELS,
  ModelId,
  type RunModel,
  type RunPermissionMode,
} from '@ariadne/contracts';
import { homedir } from 'node:os';
import {
  CODEX_RPC,
  codexErrorText,
  codexSignInProblem,
  initializeCodex as initialize,
  type CodexAccount,
  type SpawnCodex,
} from '../../codex/codex.ts';
import { LineRpc, type LineChannel } from '../../line-rpc.ts';
import { NO_CODEX_TEXT } from '../../codex/codex-program.ts';
import { cap } from '../records/text.ts';
import { modelName } from '../../usage/counts.ts';
import { codexLimits } from '../../usage/limit-reports.ts';
import { codexUsage } from '../../usage/reports.ts';
import {
  asItem,
  CODEX_TOOLS,
  completedEvents,
  startedEvents,
  toolCall,
} from './codex-items.ts';
import { record } from './record.ts';
import {
  extraFolders,
  startedNote,
  type Harness,
  type HarnessProcess,
  type HarnessSink,
  MCP_SERVER_NAME,
  type HarnessStart,
  type RunMcp,
  type ToolAnswer,
} from './harness.ts';

/**
 * Codex sandbox and approval settings for each permission mode. Codex asks
 * before anything its sandbox does not allow; `untrusted` also asks before
 * commands it does not know to be safe.
 */
const MODES: Record<
  RunPermissionMode,
  { approvalPolicy: string; sandbox: string; developerInstructions?: string }
> = {
  ask: { approvalPolicy: 'untrusted', sandbox: 'read-only' },
  acceptEdits: { approvalPolicy: 'untrusted', sandbox: 'workspace-write' },
  plan: {
    approvalPolicy: 'never',
    sandbox: 'read-only',
    developerInstructions:
      'Only read and plan in this session. Do not change files or run commands that change anything; end with your plan.',
  },
};

/** How long listing models may take before the picker goes without. */
const MODELS_WAIT_MS = 10_000;

export interface CodexHarnessOptions {
  /** Looks for the Codex to start, before each start. */
  path: () => Promise<string | undefined>;
  spawn: SpawnCodex;
  env: Record<string, string | undefined>;
  /** Ariadne's version, which Codex logs with each request. */
  version?: string | undefined;
}

/** Codex through `codex app-server`, on the user's own ChatGPT sign-in. */
export class CodexHarness implements Harness {
  readonly name = 'Codex';
  readonly freshInstructions = true;
  readonly #options: CodexHarnessOptions;

  constructor(options: CodexHarnessOptions) {
    this.#options = options;
  }

  start(params: HarnessStart, sink: HarnessSink): HarnessProcess {
    return new CodexProcess(this.#options, params, sink);
  }

  /** The models Codex lists, its default first; none when it cannot say. */
  async models(): Promise<RunModel[]> {
    const path = await this.#options.path();
    if (!path) return [];
    const channel = this.#options.spawn(path, {
      cwd: homedir(),
      env: this.#options.env,
    });
    const server = new LineRpc(channel, refuseAll, CODEX_RPC);
    let timer: NodeJS.Timeout | undefined;
    try {
      const listed = await Promise.race([
        (async () => {
          await initialize(server, this.#options.version);
          return server.request<{ data?: unknown }>('model/list', {
            limit: 100,
            includeHidden: false,
          });
        })(),
        new Promise<undefined>((resolve) => {
          timer = setTimeout(() => resolve(undefined), MODELS_WAIT_MS);
        }),
      ]);
      return modelsFrom(listed?.data);
    } catch {
      return []; // Not signed in or too old: runs use Codex's default.
    } finally {
      clearTimeout(timer);
      channel.kill();
    }
  }
}

/** Codex's model list, as the picker shows it. */
function modelsFrom(data: unknown): RunModel[] {
  if (!Array.isArray(data)) return [];
  const models: (RunModel & { isDefault: boolean })[] = [];
  for (const entry of data as unknown[]) {
    if (typeof entry !== 'object' || entry === null) continue;
    const { model, displayName, isDefault, hidden } = entry as Record<
      string,
      unknown
    >;
    const id = ModelId.safeParse(model);
    if (!id.success || hidden === true) continue;
    models.push({
      id: id.data,
      label:
        typeof displayName === 'string' && displayName.trim()
          ? cap(displayName.trim(), MAX_MODEL_LABEL_CHARS)
          : id.data,
      isDefault: isDefault === true,
    });
  }
  return models
    .sort((a, b) => Number(b.isDefault) - Number(a.isDefault))
    .slice(0, MAX_RUN_MODELS)
    .map(({ id, label }) => ({ id, label }));
}

const refuseAll = {
  notification: () => {},
  request: (method: string) =>
    Promise.reject(new Error(`Ariadne does not answer ${method}`)),
};

/** One `codex app-server`, working on one run's thread. */
class CodexProcess implements HarnessProcess {
  readonly done: Promise<void>;
  readonly #options: CodexHarnessOptions;
  readonly #params: HarnessStart;
  readonly #sink: HarnessSink;
  /** Messages waiting for a turn: Codex reads one when a turn ends. */
  readonly #queue: string[] = [];
  /** Tool calls by item, for the approvals Codex asks about them. */
  readonly #calls = new Map<string, ReturnType<typeof toolCall>>();
  /** Approvals Codex is waiting on, by its request id. */
  readonly #asking = new Map<string, AbortController>();
  #accepting = true;
  #aborted = false;
  /** Set once the run is over: Codex's late messages are ignored. */
  #over = false;
  /** What broke while taking a message from Codex. */
  #broken: Error | undefined;
  #channel: LineChannel | undefined;
  #server: LineRpc | undefined;
  #threadId: string | undefined;
  /** The model the thread says it uses, which its tokens are counted for. */
  #model: string | null = null;
  /** Set while a turn works; its id once Codex has said it. */
  #turn: { id: string | undefined } | undefined;
  /** What Codex last said in the current turn: its summary. */
  #lastText = '';
  /** Resolves once the last turn has ended and no message waits. */
  #finished: () => void = () => {};

  constructor(
    options: CodexHarnessOptions,
    params: HarnessStart,
    sink: HarnessSink,
  ) {
    this.#options = options;
    this.#params = params;
    this.#sink = sink;
    this.#queue.push(params.text);
    this.done = this.#run();
  }

  send(text: string): boolean {
    if (!this.#accepting) return false;
    this.#queue.push(text);
    this.#next();
    return true;
  }

  end(): void {
    this.#accepting = false;
    if (!this.#turn && this.#queue.length === 0) this.#finish();
  }

  abort(): void {
    this.#aborted = true;
    this.#accepting = false;
    this.#queue.length = 0;
    this.#channel?.kill();
    this.#finish();
  }

  #finish(): void {
    this.#over = true;
    this.#finished();
  }

  async #run(): Promise<void> {
    const path = await this.#options.path();
    if (!path) {
      this.#sink.fail(NO_CODEX_TEXT);
      return;
    }
    if (this.#aborted) return;
    const channel = this.#options.spawn(path, {
      cwd: this.#params.cwd,
      env: {
        ...this.#options.env,
        ...this.#params.env,
        // What `docs/mcp.md`'s setup reads its token from: left as the
        // user's, Codex would send their main token and the run's key would
        // never be used, so its tabs would miss the identity's profile.
        ...(this.#params.mcp
          ? { ARIADNE_MCP_TOKEN: this.#params.mcp.token }
          : {}),
      },
    });
    this.#channel = channel;
    try {
      const finished = new Promise<void>((resolve) => {
        this.#finished = resolve;
      });
      const exited = channel.exited.then(({ code, stderr }) => {
        if (this.#broken !== undefined) throw this.#broken;
        if (this.#aborted) return;
        const last = stderr.trim().split('\n').pop()?.trim();
        throw new Error(
          `it exited${code === null ? '' : ` with code ${code}`}${last ? `: ${last}` : ''}`,
        );
      });
      await Promise.race([this.#open(channel).then(() => finished), exited]);
    } finally {
      this.#over = true;
      // A reply resumes the thread in a new process: let this one end first.
      channel.close();
      await channel.exited;
    }
  }

  /** Signs in, starts or resumes the thread, and sends the first message. */
  async #open(channel: LineChannel): Promise<void> {
    const server = new LineRpc(
      channel,
      {
        notification: (method, params) => {
          if (!this.#over) this.#notified(method, params);
        },
        request: (method, params, id) =>
          this.#over
            ? Promise.resolve({ decision: 'cancel' })
            : this.#asked(method, params, String(id)),
        broken: (error) => {
          this.#broken ??=
            error instanceof Error ? error : new Error(String(error));
          this.#over = true;
          channel.kill();
        },
      },
      CODEX_RPC,
    );
    this.#server = server;
    const { userAgent } = await initialize(server, this.#options.version);
    const account = await server.request<CodexAccount>('account/read', {
      refreshToken: false,
    });
    // End the run before its first request rather than use an API key.
    const problem = codexSignInProblem(account);
    if (problem) {
      this.#sink.fail(problem);
      return;
    }
    const { cwd, model, permissionMode, resume, mcp, instructions } =
      this.#params;
    const mode = MODES[permissionMode];
    const developerInstructions = [instructions, mode.developerInstructions]
      .filter(Boolean)
      .join('\n\n');
    const config = {
      ...(mcp ? mcpConfig(mcp) : {}),
      ...sharedConfig(extraFolders(this.#params)),
    };
    const settings = {
      cwd,
      ...mode,
      ...(developerInstructions ? { developerInstructions } : {}),
      ...(model ? { model } : {}),
      ...(Object.keys(config).length > 0 ? { config } : {}),
    };
    const { thread, model: used } = await server.request<{
      thread: { id: string };
      model?: unknown;
    }>(
      resume ? 'thread/resume' : 'thread/start',
      resume ? { threadId: resume, ...settings } : settings,
    );
    this.#threadId = thread.id;
    this.#model = modelName(used) ?? this.#params.model;
    this.#sink.session(thread.id);
    const version =
      typeof userAgent === 'string'
        ? /\/(\d[\w.-]*)/.exec(userAgent)?.[1]
        : undefined;
    this.#sink.note(startedNote('Codex', version, used));
    this.#next();
  }

  /** Starts a turn with the next waiting message, if none is working. */
  #next(): void {
    const server = this.#server;
    const threadId = this.#threadId;
    if (!server || !threadId || this.#turn || this.#aborted) return;
    const text = this.#queue.shift();
    if (text === undefined) return;
    const turn: { id: string | undefined } = { id: undefined };
    this.#turn = turn;
    this.#lastText = '';
    server
      .request<{ turn?: { id?: unknown } }>('turn/start', {
        threadId,
        input: [{ type: 'text', text, text_elements: [] }],
      })
      .then(
        (answer) => {
          if (typeof answer.turn?.id === 'string') turn.id ??= answer.turn.id;
        },
        (error: unknown) => {
          if (this.#turn !== turn) return;
          this.#turnEnded({
            isError: true,
            text: `Codex did not start the turn: ${error instanceof Error ? error.message : String(error)}`,
          });
        },
      );
  }

  #notified(method: string, params: unknown): void {
    const data = record(params);
    switch (method) {
      case 'turn/started':
        if (this.#turn) this.#turn.id ??= turnOf(data)?.id;
        break;
      case 'item/started':
        this.#itemStarted(data['item']);
        break;
      case 'item/completed':
        this.#itemCompleted(data['item']);
        break;
      case 'turn/completed':
        this.#turnCompleted(turnOf(data));
        break;
      case 'error':
        this.#errored(data);
        break;
      case 'thread/tokenUsage/updated':
        this.#tokensUsed(data);
        break;
      case 'account/rateLimits/updated':
        this.#sink.limits?.(codexLimits(data));
        break;
      case 'serverRequest/resolved':
        this.#asking.get(String(data['requestId']))?.abort();
        break;
      default:
        break;
    }
  }

  #tokensUsed(data: Record<string, unknown>): void {
    if (data['threadId'] !== this.#threadId) return;
    const batch = codexUsage(data, this.#model);
    if (batch) this.#sink.usage(batch);
  }

  #itemStarted(value: unknown): void {
    const item = asItem(value);
    if (!item) return;
    const call = toolCall(item, this.#params.cwd);
    if (call) this.#calls.set(item.id, call);
    this.#sink.append(startedEvents(item, this.#params.cwd));
  }

  #itemCompleted(value: unknown): void {
    const item = asItem(value);
    if (!item) return;
    this.#calls.delete(item.id);
    if (item.type === 'agentMessage' && typeof item['text'] === 'string')
      this.#lastText = item['text'];
    const { events, files } = completedEvents(item, this.#params.cwd);
    this.#sink.append(events, files);
  }

  #turnCompleted(turn: TurnInfo | undefined): void {
    if (!this.#turn) return;
    const status = turn?.status;
    if (status === 'completed')
      this.#turnEnded({ isError: false, text: this.#lastText });
    else
      this.#turnEnded({
        isError: true,
        text:
          status === 'interrupted'
            ? 'Interrupted.'
            : codexErrorText(turn?.error?.message ?? '', turn?.error?.info),
      });
  }

  #turnEnded(end: { isError: boolean; text: string }): void {
    this.#turn = undefined;
    this.#sink.turnEnded({ ...end, turns: 1 });
    // Like Claude Code, Codex exits once every message has been answered.
    if (this.#queue.length > 0 && !this.#aborted) this.#next();
    else {
      this.#accepting = false;
      this.#finish();
    }
  }

  #errored(data: Record<string, unknown>): void {
    // Codex retries some errors itself (reconnecting); only the last counts.
    if (data['willRetry'] === true) return;
    const error = data['error'];
    if (typeof error !== 'object' || error === null) return;
    const { message, codexErrorInfo } = error as Record<string, unknown>;
    this.#sink.error(
      codexErrorText(
        typeof message === 'string' ? message : '',
        codexErrorInfo,
      ),
    );
  }

  /** Answers a request from Codex: approvals go to the user. */
  async #asked(
    method: string,
    params: unknown,
    requestId: string,
  ): Promise<unknown> {
    const data = record(params);
    const itemId = typeof data['itemId'] === 'string' ? data['itemId'] : '';
    let call = this.#calls.get(itemId);
    if (method === 'item/commandExecution/requestApproval')
      call = {
        tool: CODEX_TOOLS.command,
        input: {
          command:
            typeof data['command'] === 'string'
              ? data['command']
              : call?.input['command'],
          cwd: data['cwd'] ?? call?.input['cwd'],
          ...(typeof data['reason'] === 'string'
            ? { reason: data['reason'] }
            : {}),
        },
      };
    else if (method === 'item/fileChange/requestApproval')
      call = {
        tool: CODEX_TOOLS.patch,
        input: {
          ...call?.input,
          ...(typeof data['reason'] === 'string'
            ? { reason: data['reason'] }
            : {}),
        },
      };
    else {
      this.#sink.note(
        `Codex asked for something Ariadne cannot answer yet (${method}), so it was declined.`,
      );
      throw new Error(`Ariadne does not answer ${method}`);
    }
    const abort = new AbortController();
    this.#asking.set(requestId, abort);
    try {
      const answer = await this.#sink.ask({ ...call, signal: abort.signal });
      return { decision: decision(answer) };
    } finally {
      this.#asking.delete(requestId);
    }
  }
}

/**
 * Codex's form of the user's answer. Codex takes no reason with a denial,
 * so a message the user gave reaches Claude Code only.
 */
function decision(answer: ToolAnswer): string {
  if (answer.allow) return 'accept';
  return answer.interrupt ? 'cancel' : 'decline';
}

interface TurnInfo {
  id: string | undefined;
  status: string | undefined;
  error: { message: string | undefined; info: unknown } | undefined;
}

/** The turn a notification carries, as far as a run needs it. */
function turnOf(data: Record<string, unknown>): TurnInfo | undefined {
  const turn = data['turn'];
  if (typeof turn !== 'object' || turn === null) return undefined;
  const { id, status, error } = turn as Record<string, unknown>;
  const failure =
    typeof error === 'object' && error !== null
      ? (error as Record<string, unknown>)
      : undefined;
  return {
    id: typeof id === 'string' ? id : undefined,
    status: typeof status === 'string' ? status : undefined,
    error: failure && {
      message:
        typeof failure['message'] === 'string' ? failure['message'] : undefined,
      info: failure['codexErrorInfo'],
    },
  };
}

/**
 * The run's own key to Ariadne's MCP server, over the user's `ariadne`
 * server if they set one up (Codex lays a thread's config over theirs).
 */
/**
 * The shared folder as a writable root of Codex's `workspace-write`
 * sandbox; the read-only sandbox reads it anyway.
 */
function sharedConfig(folders: string[]): Record<string, unknown> {
  return folders.length > 0
    ? { sandbox_workspace_write: { writable_roots: folders } }
    : {};
}

function mcpConfig({ url, token }: RunMcp): Record<string, unknown> {
  return {
    mcp_servers: {
      [MCP_SERVER_NAME]: {
        url,
        http_headers: { Authorization: `Bearer ${token}` },
        enabled: true,
      },
    },
  };
}
