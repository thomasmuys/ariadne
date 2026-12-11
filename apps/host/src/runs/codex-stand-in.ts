import type { SpawnCodex } from '../codex/codex.ts';
import type { LineChannel } from '../line-rpc.ts';

/**
 * A stand-in for `codex app-server` in tests: it answers the requests a run
 * makes the way Codex does, and plays a script for each turn.
 */

type Json = Record<string, unknown>;

/** What a turn's script can do. */
export interface TurnTools {
  /** Sends a notification about the turn's thread and turn. */
  notify(method: string, params: Json): void;
  /** Asks the client something (an approval) and waits for its answer. */
  ask(method: string, params: Json): Promise<unknown>;
  /** The program dies, printing `stderr`. */
  crash(code: number, stderr: string): void;
}

export type CodexTurn = (
  text: string,
  tools: TurnTools,
) => Promise<void> | void;

export interface FakeCodexOptions {
  /** What `account/read` answers. */
  account?: Json | null;
  requiresOpenaiAuth?: boolean;
  /** How each turn ends; `completed` when left out. */
  status?: 'completed' | 'failed';
  models?: Json[];
  /** The MCP servers in the user's own Codex config; false for a Codex without `config/read`. */
  mcpServers?: Json | false;
  /** What `account/rateLimits/read` answers; unknown to it when left out. */
  rateLimits?: Json;
}

/** A command started, approved through the client, and run. */
export async function approvedCommand(
  tools: TurnTools,
  command: string,
  output: string,
): Promise<unknown> {
  const item = {
    type: 'commandExecution',
    id: 'cmd-1',
    command,
    cwd: '/work',
    status: 'inProgress',
  };
  tools.notify('item/started', { item });
  const answer = await tools.ask('item/commandExecution/requestApproval', {
    itemId: 'cmd-1',
    command,
    cwd: '/work',
    reason: 'Runs the tests',
  });
  const accepted = (answer as Json)['decision'] === 'accept';
  tools.notify('item/completed', {
    item: {
      ...item,
      status: accepted ? 'completed' : 'declined',
      aggregatedOutput: accepted ? output : null,
      exitCode: accepted ? 0 : null,
    },
  });
  return answer;
}

export function said(tools: TurnTools, id: string, text: string): void {
  tools.notify('item/completed', {
    item: { type: 'agentMessage', id, text, phase: null },
  });
}

/** How the stand-in answers each request a run makes, by method. */
function replies(
  options: FakeCodexOptions,
): Record<string, (params: Json) => unknown> {
  return {
    initialize: () => ({ userAgent: 'ariadne/0.175.0 (Linux; x86_64)' }),
    'account/read': () => ({
      account:
        options.account === undefined
          ? { type: 'chatgpt', email: null, planType: 'plus' }
          : options.account,
      requiresOpenaiAuth: options.requiresOpenaiAuth ?? true,
    }),
    'thread/start': () => ({
      thread: { id: 'thread-1' },
      model: 'gpt-6.2-astra',
    }),
    'thread/resume': (params) => ({ thread: { id: params['threadId'] } }),
    'model/list': () => ({ data: options.models ?? [] }),
    ...(options.rateLimits
      ? { 'account/rateLimits/read': () => options.rateLimits }
      : {}),
    ...(options.mcpServers === false
      ? {}
      : {
          'config/read': () => ({
            config: { model: null, mcp_servers: options.mcpServers ?? {} },
          }),
        }),
  };
}

/** One stand-in `codex app-server` process. */
class FakeProcess {
  readonly exited: Promise<{ code: number | null; stderr: string }>;
  #listener: (line: string) => void = () => {};
  #exit: (value: { code: number | null; stderr: string }) => void = () => {};
  #open = true;
  readonly #waiting = new Map<number, (result: unknown) => void>();
  #asked = 0;
  #turns = 0;

  readonly turn: CodexTurn;
  readonly options: FakeCodexOptions;
  readonly requests: { method: string; params: Json }[];

  constructor(
    turn: CodexTurn,
    options: FakeCodexOptions,
    requests: { method: string; params: Json }[],
  ) {
    this.turn = turn;
    this.options = options;
    this.requests = requests;
    this.exited = new Promise((resolve) => (this.#exit = resolve));
  }

  listen(listener: (line: string) => void): void {
    this.#listener = listener;
  }

  /** Sends a message later, as a real process would. */
  out(message: Json): void {
    if (this.#open)
      setImmediate(() => this.#open && this.#listener(JSON.stringify(message)));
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
      if (id !== undefined) this.#waiting.get(id)?.(message['result']);
      return;
    }
    this.requests.push({ method, params });
    if (id === undefined) return;
    if (method === 'turn/start') {
      const turnId = `turn-${++this.#turns}`;
      this.out({ id, result: { turn: { id: turnId, status: 'inProgress' } } });
      const input = (params['input'] as { text: string }[])[0];
      void this.#play(String(params['threadId']), turnId, input?.text ?? '');
      return;
    }
    const reply = replies(this.options)[method];
    this.out(
      reply
        ? { id, result: reply(params) }
        : { id, error: { code: -32601, message: 'Unknown method' } },
    );
  }

  async #play(threadId: string, turnId: string, text: string): Promise<void> {
    this.out({
      method: 'turn/started',
      params: { threadId, turn: { id: turnId, status: 'inProgress' } },
    });
    await this.turn(text, {
      notify: (method, params) =>
        this.out({ method, params: { threadId, turnId, ...params } }),
      ask: (method, params) =>
        new Promise((resolve) => {
          const id = 1000 + this.#asked++;
          this.#waiting.set(id, resolve);
          this.out({ method, id, params: { threadId, turnId, ...params } });
        }),
      crash: (code, stderr) => this.finish(code, stderr),
    });
    const failed = this.options.status === 'failed';
    this.out({
      method: 'turn/completed',
      params: {
        threadId,
        turn: {
          id: turnId,
          status: failed ? 'failed' : 'completed',
          error: failed
            ? { message: 'Unauthorized', codexErrorInfo: 'unauthorized' }
            : null,
        },
      },
    });
  }
}

/** A stand-in Codex; `spawn` starts one process of it per call. */
export function fakeCodex(turn: CodexTurn, options: FakeCodexOptions = {}) {
  const requests: { method: string; params: Json }[] = [];
  let processes = 0;
  let killed = 0;
  let running = 0;
  const spawn: SpawnCodex = () => {
    processes += 1;
    running += 1;
    const fake = new FakeProcess(turn, options, requests);
    void fake.exited.then(() => (running -= 1));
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
    requests,
    /** The requests made with `method`, in order. */
    sent: (method: string) =>
      requests.filter((request) => request.method === method),
    get processes() {
      return processes;
    },
    get killed() {
      return killed;
    },
    /** Processes that have not exited yet. */
    get running() {
      return running;
    },
  };
}
