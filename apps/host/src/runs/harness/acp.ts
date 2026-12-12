import type { RunModel } from '@ariadne/contracts';
import { homedir } from 'node:os';
import type { AcpAccess } from '../../acp/acp-access.ts';
import { LineRpc, type LineChannel } from '../../line-rpc.ts';
import { cap, MAX_TEXT_CHARS } from '../records/text.ts';
import {
  callInput,
  isCallOver,
  mergeCall,
  READ_KINDS,
  resultOf,
  staysInFolder,
  toolEvent,
  toolName,
  type AcpCall,
} from './acp-calls.ts';
import { isAuthRequired } from '../../acp/acp-protocol.ts';
import { listAcpModels } from '../../acp/acp-session-check.ts';
import { openSession, outcome, RunEnds } from './acp-session.ts';
import { acpUsage } from '../../usage/reports.ts';
import { record } from './record.ts';
import {
  type Harness,
  type HarnessProcess,
  type HarnessSink,
  type HarnessStart,
  type ToolAnswer,
  withInstructions,
} from './harness.ts';

/**
 * How long an agent may take to start and open its session. One that waits
 * for a sign-in of its own (Gemini CLI does, when its login has expired)
 * never answers.
 */
const OPEN_TIMEOUT_MS = 60_000;

/** How long listing the agent's models may take: within a desktop call's 10 s. */
const MODELS_WAIT_MS = 9_000;

/** Told to an agent with no plan mode of its own, before each message. */
const PLAN_TEXT =
  'Only read and plan in this session. Do not change files or run commands that change anything; end with your plan.';

export interface AcpHarnessOptions extends AcpAccess {
  /** Ariadne's version, which the agent may log. */
  version?: string | undefined;
}

/**
 * An agent that speaks the Agent Client Protocol (Gemini CLI, Antigravity
 * CLI), started as the user's own installed program on its own sign-in.
 */
export class AcpHarness implements Harness {
  readonly name: string;
  readonly #options: AcpHarnessOptions;

  constructor(options: AcpHarnessOptions) {
    this.#options = options;
    this.name = options.agent.name;
  }

  start(params: HarnessStart, sink: HarnessSink): HarnessProcess {
    return new AcpProcess(this.#options, params, sink);
  }

  /**
   * ACP agents list their models only inside a session: for one whose
   * profile says it lists them, a session is opened in an empty folder and
   * closed again, asking nothing. The others offer none, and runs use the
   * agent's own default.
   */
  models(): Promise<RunModel[]> {
    if (!this.#options.agent.listsModels) return Promise.resolve([]);
    return listAcpModels(this.#options, { timeoutMs: MODELS_WAIT_MS });
  }
}

/** One ACP agent process, working on one run's session. */
class AcpProcess implements HarnessProcess {
  readonly done: Promise<void>;
  readonly #options: AcpHarnessOptions;
  readonly #params: HarnessStart;
  readonly #sink: HarnessSink;
  readonly #name: string;
  /** Messages waiting for a turn: the agent takes one prompt at a time. */
  readonly #queue: string[] = [];
  /** Tool calls the agent started and has not ended. */
  readonly #calls = new Map<string, AcpCall>();
  /** Permission requests the agent waits on. */
  readonly #asking = new Set<AbortController>();
  #accepting = true;
  #aborted = false;
  /** Set once the run is over: the agent's late messages are ignored. */
  #over = false;
  /** Set while `session/load` replays the session's history. */
  #replaying = false;
  #broken: Error | undefined;
  #channel: LineChannel | undefined;
  #rpc: LineRpc | undefined;
  #sessionId: string | undefined;
  /** Whether the agent has a plan mode of its own, set for this run. */
  #agentPlans = false;
  #model: string | null = null;
  /** The session's cost from the agent's last `usage_update`, if any. */
  #cost: unknown;
  /** Set while a turn works. */
  #turn: object | undefined;
  /** The message the agent is writing, from its chunks. */
  #message = { id: undefined as string | undefined, text: '' };
  /** What the agent last said in the current turn: its summary. */
  #lastText = '';
  #finished: () => void = () => {};

  constructor(
    options: AcpHarnessOptions,
    params: HarnessStart,
    sink: HarnessSink,
  ) {
    this.#options = options;
    this.#params = params;
    this.#sink = sink;
    this.#name = options.agent.name;
    // A resumed session got the instructions when it started.
    this.#queue.push(
      params.resume
        ? params.text
        : withInstructions(params.text, params.instructions),
    );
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
    if (this.#turn && this.#sessionId)
      this.#rpc?.notify('session/cancel', { sessionId: this.#sessionId });
    // The prompt then fails as the agent exits: that is no turn's end.
    this.#turn = undefined;
    for (const asking of this.#asking) asking.abort();
    this.#channel?.kill();
    this.#finish();
  }

  #finish(): void {
    this.#over = true;
    this.#finished();
  }

  async #run(): Promise<void> {
    const { agent } = this.#options;
    const program = await this.#options.find();
    if (!program) {
      this.#sink.fail(agent.notInstalled);
      return;
    }
    const given = {
      ...this.#options.env,
      ...agent.extraEnv,
      ...this.#params.env,
    };
    const env = { ...given, ...(await agent.runEnv?.(given)) };
    const problem = await agent.signInProblem?.({
      cwd: this.#params.cwd,
      home: this.#options.home ?? homedir(),
      env,
    });
    if (problem) {
      this.#sink.fail(problem);
      return;
    }
    if (this.#aborted) return;
    const channel = this.#options.spawn(
      { command: program.command, args: [...program.args, ...agent.args] },
      { cwd: this.#params.cwd, env },
    );
    this.#channel = channel;
    try {
      const finished = new Promise<void>((resolve) => {
        this.#finished = resolve;
      });
      const exited = channel.exited.then(({ code, stderr }) => {
        if (this.#broken !== undefined) throw this.#broken;
        if (this.#aborted || this.#over) return;
        const last = stderr.trim().split('\n').pop()?.trim();
        throw new Error(
          `it exited${code === null ? '' : ` with code ${code}`}${last ? `: ${last}` : ''}`,
        );
      });
      const opened = this.#openInTime(channel).then(
        () => finished,
        (error: unknown) => {
          if (!(error instanceof RunEnds)) throw error;
          this.#sink.fail(error.message);
        },
      );
      await Promise.race([opened, exited]);
    } finally {
      this.#over = true;
      // A reply resumes the session in a new process: let this one end first.
      channel.close();
      await channel.exited;
    }
  }

  /** Opens the run's session, or ends the run if that takes too long. */
  async #openInTime(channel: LineChannel): Promise<void> {
    let timer: NodeJS.Timeout | undefined;
    try {
      const open = this.#open(channel);
      // Once the time is up, what it does later no longer matters.
      open.catch(() => {});
      await Promise.race([
        open,
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(
            () =>
              reject(
                new RunEnds(
                  `${this.#name} did not start in time. It may be waiting for you to sign in: ${this.#options.agent.signIn}`,
                ),
              ),
            this.#options.openTimeoutMs ?? OPEN_TIMEOUT_MS,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** Starts the agent, opens the run's session, and sends the first message. */
  async #open(channel: LineChannel): Promise<void> {
    const rpc = new LineRpc(
      channel,
      {
        notification: (method, params) => {
          if (!this.#over && method === 'session/update') this.#updated(params);
        },
        request: (method, params) =>
          this.#over
            ? Promise.resolve({ outcome: { outcome: 'cancelled' } })
            : this.#asked(method, params),
        broken: (error) => {
          this.#broken ??=
            error instanceof Error ? error : new Error(String(error));
          this.#over = true;
          channel.kill();
        },
      },
      { name: this.#name, jsonrpc: true },
    );
    this.#rpc = rpc;
    const session = await openSession({
      rpc,
      agent: this.#options.agent,
      params: this.#params,
      sink: this.#sink,
      version: this.#options.version,
      replaying: (on) => {
        this.#replaying = on;
      },
    });
    this.#sessionId = session.id;
    this.#agentPlans = session.agentPlans;
    this.#model = session.model;
    this.#next();
  }

  /** Starts a turn with the next waiting message, if none is working. */
  #next(): void {
    const rpc = this.#rpc;
    const sessionId = this.#sessionId;
    if (!rpc || !sessionId || this.#turn || this.#aborted) return;
    const text = this.#queue.shift();
    if (text === undefined) return;
    const turn = {};
    this.#turn = turn;
    this.#lastText = '';
    const plan =
      this.#params.permissionMode === 'plan' && !this.#agentPlans
        ? [{ type: 'text', text: PLAN_TEXT }]
        : [];
    rpc
      .request('session/prompt', {
        sessionId,
        prompt: [...plan, { type: 'text', text }],
      })
      .then(
        (answer) => {
          this.#sink.usage(acpUsage(answer, this.#model, this.#cost));
          if (this.#turn === turn)
            this.#turnEnded(record(answer)['stopReason']);
        },
        (error: unknown) => {
          // A failed or stopped turn still spent tokens: it leaves a turn
          // the agent did not count, with the session's last cost. One
          // refused for want of a sign-in spent nothing.
          if (!isAuthRequired(error))
            this.#sink.usage(acpUsage(undefined, this.#model, this.#cost));
          if (this.#turn !== turn) return;
          this.#flush();
          this.#endTurn({
            isError: true,
            text: isAuthRequired(error)
              ? `${this.#name} is not signed in: ${this.#options.agent.signIn}`
              : `${this.#name} stopped the turn: ${error instanceof Error ? error.message : String(error)}`,
          });
        },
      );
  }

  #turnEnded(stopReason: unknown): void {
    this.#flush();
    const words: Record<string, string> = {
      cancelled: 'Interrupted.',
      max_tokens: `${this.#name} stopped at the model's length limit. Reply to continue.`,
      max_turn_requests: `${this.#name} stopped after too many steps in one turn. Reply to continue.`,
      refusal: `${this.#name} refused to go on with this request.`,
    };
    const reason = typeof stopReason === 'string' ? stopReason : 'end_turn';
    this.#endTurn(
      reason === 'end_turn'
        ? { isError: false, text: this.#lastText }
        : {
            isError: true,
            text:
              words[reason] ??
              `${this.#name} stopped (${reason.slice(0, 40)}).`,
          },
    );
  }

  #endTurn(end: { isError: boolean; text: string }): void {
    this.#turn = undefined;
    this.#calls.clear();
    this.#sink.turnEnded({ ...end, turns: 1 });
    // Like Claude Code, the agent exits once every message has been answered.
    if (this.#queue.length > 0 && !this.#aborted) this.#next();
    else {
      this.#accepting = false;
      this.#finish();
    }
  }

  /** Records what the agent wrote so far as one message. */
  #flush(): void {
    const { text } = this.#message;
    this.#message = { id: undefined, text: '' };
    if (!text.trim()) return;
    const said = cap(text, MAX_TEXT_CHARS);
    this.#lastText = said;
    this.#sink.append([{ kind: 'text', text: said }]);
  }

  #updated(params: unknown): void {
    const data = record(params);
    if (this.#replaying || data['sessionId'] !== this.#sessionId) return;
    const update = record(data['update']);
    switch (update['sessionUpdate']) {
      case 'agent_message_chunk':
        this.#chunk(update);
        break;
      case 'tool_call':
      case 'tool_call_update':
        this.#toolCall(update);
        break;
      case 'usage_update':
        this.#cost = update['cost'];
        break;
      default:
        break;
    }
  }

  #chunk(update: Record<string, unknown>): void {
    const content = record(update['content']);
    if (content['type'] !== 'text' || typeof content['text'] !== 'string')
      return;
    const id =
      typeof update['messageId'] === 'string' ? update['messageId'] : undefined;
    if (id !== this.#message.id && this.#message.text) this.#flush();
    this.#message.id = id;
    // Keep no more than a message can store.
    if (this.#message.text.length <= MAX_TEXT_CHARS)
      this.#message.text += content['text'];
  }

  #toolCall(update: Record<string, unknown>): void {
    const id = update['toolCallId'];
    if (typeof id !== 'string') return;
    const known = this.#calls.get(id);
    const call = mergeCall(known, update);
    if (!call) return;
    const { cwd } = this.#params;
    if (!known) {
      this.#flush();
      this.#sink.append([toolEvent(call, cwd)]);
    }
    if (isCallOver(call)) {
      this.#calls.delete(id);
      const { events, files } = resultOf(call, cwd);
      this.#sink.append(events, files);
    } else {
      this.#calls.set(id, call);
    }
  }

  /** Answers a request from the agent: permission requests go to the user. */
  async #asked(method: string, params: unknown): Promise<unknown> {
    if (method !== 'session/request_permission') {
      this.#sink.note(
        `${this.#name} asked for something Ariadne cannot answer (${method.slice(0, 80)}), so it was declined.`,
      );
      throw new Error(`Ariadne does not answer ${method}`);
    }
    const data = record(params);
    const options = Array.isArray(data['options'])
      ? data['options'].map(record)
      : [];
    const toolCall = record(data['toolCall']);
    const id = toolCall['toolCallId'];
    const call = mergeCall(
      typeof id === 'string' ? this.#calls.get(id) : undefined,
      toolCall,
    );
    if (!call) return { outcome: { outcome: 'cancelled' } };
    const answer = await this.#decide(call);
    if (!answer.allow && answer.interrupt && this.#sessionId)
      this.#rpc?.notify('session/cancel', { sessionId: this.#sessionId });
    return outcome(options, answer);
  }

  /** The answer to a tool call: the run's permission mode's, or the user's. */
  async #decide(call: AcpCall): Promise<ToolAnswer> {
    const { permissionMode, cwd } = this.#params;
    if (permissionMode === 'plan' && !READ_KINDS.has(call.kind))
      return { allow: false, message: 'This run only reads and plans.' };
    if (
      permissionMode === 'acceptEdits' &&
      call.kind === 'edit' &&
      staysInFolder(call, cwd)
    )
      return { allow: true };
    const abort = new AbortController();
    this.#asking.add(abort);
    try {
      return await this.#sink.ask({
        tool: toolName(call),
        input: callInput(call, cwd),
        signal: abort.signal,
      });
    } finally {
      this.#asking.delete(abort);
    }
  }
}
