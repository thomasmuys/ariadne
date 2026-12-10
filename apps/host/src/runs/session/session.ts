import type {
  Options,
  PermissionMode,
  PermissionResult,
  SDKMessage,
  SDKUserMessage,
} from '@anthropic-ai/claude-agent-sdk';
import type {
  RunPermissionMode,
  RunPermissionRequest,
  RunStatus,
} from '@ariadne/contracts';
import { randomUUID } from 'node:crypto';
import { signInProblem, type RunQuery } from '../../claude-code/claude-code.ts';
import type { RunRecords, RunRow } from '../records/records.ts';
import { cap, json, MAX_ERROR_CHARS, thrownText } from '../records/text.ts';
import type { Runs } from '../tracker.ts';
import { NO_CLAUDE_TEXT } from '../../claude-code/claude-program.ts';
import { InputQueue } from '../../claude-code/input-queue.ts';
import {
  assistantEvents,
  MAX_TOOL_CHARS,
  resultEvent,
  toolResultEvents,
  type InitMessage,
  type ResultMessage,
} from './messages.ts';

/** How long shutdown waits for runs to stop before marking them itself. */
const SHUTDOWN_WAIT_MS = 3_000;
/** How long `stop` waits for Claude Code to exit before it answers. */
const STOP_WAIT_MS = 5_000;
const INTERRUPTED_TEXT =
  'Ariadne stopped while this run was working. Reply to resume it.';

const SDK_MODES: Record<RunPermissionMode, PermissionMode> = {
  ask: 'default',
  acceptEdits: 'acceptEdits',
  plan: 'plan',
};

/** Waits for `promise`, but no longer than `ms`. */
async function within(promise: Promise<unknown>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  await Promise.race([
    promise.then(
      () => {},
      () => {},
    ),
    new Promise((resolve) => {
      timer = setTimeout(resolve, ms);
    }),
  ]);
  clearTimeout(timer);
}

interface PendingRequest {
  request: RunPermissionRequest;
  resolve: (result: PermissionResult) => void;
}

/** A run whose Claude Code process is working now. */
interface Live {
  id: string;
  /** The folder Claude Code works in. */
  cwd: string;
  input: InputQueue;
  abort: AbortController;
  pending: Map<string, PendingRequest>;
  /** User messages sent that no turn has answered yet. */
  unanswered: Set<string>;
  /** Set when the run is being ended on purpose. */
  ending: 'stop' | 'shutdown' | undefined;
  /** The run's cost before this process started. */
  costBefore: number;
  /** The last turn's end, if any turn ended. */
  lastResult: { isError: boolean; text: string } | undefined;
  /** An error Claude Code reported on a message, in words for the user. */
  error: string | undefined;
  done: Promise<void>;
}

/**
 * The Claude Code processes of working runs: starting them, sending them the
 * user's messages and answers, recording what they do, and ending them.
 */
export class Sessions {
  readonly #records: RunRecords;
  readonly #tracker: Runs | undefined;
  readonly #query: RunQuery;
  readonly #claudePath: () => Promise<string | undefined>;
  readonly #env: Record<string, string | undefined>;
  readonly #now: () => Date;
  readonly #onEnd: () => void;
  readonly #live = new Map<string, Live>();
  readonly #closed: () => boolean;

  constructor(options: {
    records: RunRecords;
    tracker: Runs | undefined;
    query: RunQuery;
    claudePath: () => Promise<string | undefined>;
    env: Record<string, string | undefined>;
    now: () => Date;
    /** True once the host is shutting down. */
    closed: () => boolean;
    /** Called after a run's Claude Code exits and its end is recorded. */
    onEnd: () => void;
  }) {
    this.#records = options.records;
    this.#tracker = options.tracker;
    this.#query = options.query;
    this.#claudePath = options.claudePath;
    this.#env = options.env;
    this.#now = options.now;
    this.#onEnd = options.onEnd;
    this.#closed = options.closed;
  }

  /** Whether the run's Claude Code is working now. */
  isLive(id: string): boolean {
    return this.#live.has(id);
  }

  /** Permission requests the run is waiting on. */
  pending(id: string): RunPermissionRequest[] {
    const live = this.#live.get(id);
    return live
      ? [...live.pending.values()].map((pending) => pending.request)
      : [];
  }

  /** Starts Claude Code for a run, resuming `sessionId` when given. */
  launch(row: RunRow, text: string, sessionId?: string): void {
    const live: Live = {
      id: row.id,
      cwd: row.workdir ?? row.folder,
      input: new InputQueue(),
      abort: new AbortController(),
      pending: new Map(),
      unanswered: new Set(),
      ending: undefined,
      costBefore: row.costUsd ?? 0,
      lastResult: undefined,
      error: undefined,
      done: Promise.resolve(),
    };
    this.#live.set(row.id, live);
    live.input.push(this.#userMessage(live, text));
    const options: Options = {
      cwd: live.cwd,
      abortController: live.abort,
      permissionMode: SDK_MODES[row.permissionMode],
      canUseTool: (tool, input, { signal }) =>
        this.#ask(live, { tool, input, signal }),
      // The user's and the folder's settings, CLAUDE.md and MCP servers
      // load as they do in a terminal.
      settingSources: ['user', 'project', 'local'],
      systemPrompt: { type: 'preset', preset: 'claude_code' },
      env: this.#env,
      ...(row.model ? { model: row.model } : {}),
      ...(sessionId ? { resume: sessionId } : {}),
    };
    const endWork = this.#tracker?.begin();
    live.done = this.#follow(live, options).finally(() => endWork?.());
  }

  /**
   * Sends a reply to a working run as its next message, declining pending
   * permission requests so Claude reads it. Waits for a run that is
   * finishing its last turn to exit. False when no run is working to take it.
   */
  async send(id: string, text: string): Promise<boolean> {
    for (;;) {
      const live = this.#live.get(id);
      if (!live) return false;
      if (!live.input.ended && live.ending === undefined) {
        this.#declineAll(live, {
          behavior: 'deny',
          message: 'The user replied instead. Read their message.',
        });
        this.#records.append(id, [{ kind: 'user', text }]);
        live.input.push(this.#userMessage(live, text));
        return true;
      }
      // Claude Code is finishing its last turn: go on once it has exited.
      await live.done;
    }
  }

  /** Stops a working run, waiting a little for Claude Code to exit. */
  async stop(id: string): Promise<void> {
    const live = this.#live.get(id);
    if (!live || live.ending !== undefined) return;
    this.#end(live, 'stop');
    await within(live.done, STOP_WAIT_MS);
  }

  /** Answers a permission request. False when it was no longer waiting. */
  answer(
    id: string,
    requestId: string,
    answer: { allow: boolean; message?: string | undefined },
  ): boolean {
    const live = this.#live.get(id);
    const pending = live?.pending.get(requestId);
    if (!live || !pending) return false;
    this.#settle(
      live,
      pending,
      answer.allow
        ? { behavior: 'allow' }
        : {
            behavior: 'deny',
            message: answer.message?.trim() || 'The user said no.',
          },
    );
    return true;
  }

  /**
   * Ends every working run for shutdown (call once `closed` is true): each
   * becomes `interrupted`, and a reply later resumes it. Waits a little for
   * Claude Code to exit.
   */
  async close(): Promise<void> {
    const lives = [...this.#live.values()];
    for (const live of lives)
      if (live.ending === undefined) this.#end(live, 'shutdown');
    await within(
      Promise.allSettled(lives.map((live) => live.done)),
      SHUTDOWN_WAIT_MS,
    );
    // Any that did not exit in time are cut off all the same.
    this.interruptStale();
  }

  /** Runs left working by a host that stopped are cut off: mark them. */
  interruptStale(): void {
    const stale = this.#records
      .working()
      .filter(({ id }) => !this.#live.has(id) || this.#closed());
    for (const { id, worktree, review } of stale) {
      const now = this.#now().toISOString();
      this.#records.update(id, {
        status: 'interrupted',
        updatedAt: now,
        endedAt: now,
        // A queued run's work so far can be kept or thrown away; a reply
        // resumes it instead.
        review: worktree !== null ? 'pending' : review,
      });
      this.#live.delete(id);
      this.#records.note(id, INTERRUPTED_TEXT);
      this.#records.announce(id);
    }
  }

  async #follow(live: Live, options: Options): Promise<void> {
    let thrown: unknown;
    try {
      const path = await this.#claudePath();
      if (!path) live.error = NO_CLAUDE_TEXT;
      else if (live.ending === undefined && !live.abort.signal.aborted) {
        for await (const message of this.#query({
          prompt: live.input,
          options: { ...options, pathToClaudeCodeExecutable: path },
        })) {
          this.#handle(live, message);
        }
      }
    } catch (error) {
      thrown = error;
      // Leave nothing running when the run cannot follow it any more.
      live.abort.abort();
    }
    live.input.end();
    if (this.#live.get(live.id) !== live) return; // Already cut off at shutdown.
    try {
      this.#declineAll(live, { behavior: 'deny', message: 'The run ended.' });
      this.#live.delete(live.id);
      if (this.#records.exists(live.id)) this.#finish(live, thrown);
    } catch (error) {
      this.#live.delete(live.id);
      console.error('[host] could not record the end of a run', error);
    }
    this.#onEnd();
  }

  #finish(live: Live, thrown: unknown): void {
    const { status, error, note } = this.#outcome(live, thrown);
    if (note) this.#records.note(live.id, note);
    // A queued run's work waits for review once it stops working.
    const row = this.#records.require(live.id);
    const review = row.worktree !== null ? 'pending' : row.review;
    this.#records.update(live.id, {
      status,
      error,
      endedAt: this.#now().toISOString(),
      review,
    });
    this.#records.announce(live.id);
  }

  /** How a run ended once its Claude Code exited. */
  #outcome(
    live: Live,
    thrown: unknown,
  ): { status: RunStatus; error: string | null; note?: string } {
    if (live.ending === 'stop')
      return { status: 'stopped', error: null, note: 'Stopped.' };
    if (live.ending === 'shutdown')
      return { status: 'interrupted', error: null, note: INTERRUPTED_TEXT };
    if (live.error) return { status: 'failed', error: live.error };
    if (thrown !== undefined)
      return {
        status: 'failed',
        error: cap(
          `Claude Code stopped: ${thrownText(thrown)}`,
          MAX_ERROR_CHARS,
        ),
      };
    if (!live.lastResult)
      return {
        status: 'failed',
        error: 'Claude Code ended without finishing.',
      };
    if (live.lastResult.isError)
      return {
        status: 'failed',
        error: cap(
          live.lastResult.text || 'Claude Code failed.',
          MAX_ERROR_CHARS,
        ),
      };
    return { status: 'done', error: null };
  }

  #handle(live: Live, message: SDKMessage): void {
    if (
      'session_id' in message &&
      typeof message.session_id === 'string' &&
      message.session_id &&
      this.#records.require(live.id).sessionId !== message.session_id
    )
      this.#records.update(live.id, { sessionId: message.session_id });

    if (message.type === 'system' && message.subtype === 'init') {
      this.#onInit(live, message);
    } else if (message.type === 'assistant') {
      const { events, files, error } = assistantEvents(message, live.cwd);
      if (error) live.error = error;
      this.#records.append(live.id, events, files);
    } else if (message.type === 'user') {
      this.#records.append(live.id, toolResultEvents(message));
    } else if (message.type === 'result') {
      this.#onResult(live, message);
    }
  }

  #onInit(live: Live, message: InitMessage): void {
    this.#records.note(
      live.id,
      `Claude Code ${message.claude_code_version} started.`,
    );
    // End the run before its first request rather than bill an API account.
    const problem = signInProblem(message.apiKeySource);
    if (problem) {
      live.error = problem;
      this.#fail(live);
    }
  }

  #onResult(live: Live, message: ResultMessage): void {
    const event = resultEvent(message);
    live.lastResult = { isError: event.isError, text: event.text };
    // A turn that ended well outweighs errors Claude Code recovered from.
    if (!event.isError && live.ending === undefined) live.error = undefined;
    this.#records.append(live.id, [event]);
    this.#records.update(live.id, {
      costUsd: live.costBefore + message.total_cost_usd,
    });
    // The turn answered these messages. Once nothing is left unanswered,
    // end the input so Claude Code exits instead of waiting.
    // Claude Code may not echo the ids; then count everything answered
    // rather than wait for an answer that never comes.
    const answered =
      'user_message_uuids' in message ? message.user_message_uuids : undefined;
    if (answered?.some((uuid) => live.unanswered.has(uuid)))
      for (const uuid of answered) live.unanswered.delete(uuid);
    else live.unanswered.clear();
    if (live.unanswered.size === 0) live.input.end();
    this.#records.announce(live.id);
  }

  /** Asks the user about a tool call and waits for the answer. */
  #ask(
    live: Live,
    call: {
      tool: string;
      input: Record<string, unknown>;
      signal: AbortSignal;
    },
  ): Promise<PermissionResult> {
    const { tool, input, signal } = call;
    if (live.ending !== undefined || signal.aborted)
      return Promise.resolve({ behavior: 'deny', message: 'The run ended.' });
    const request: RunPermissionRequest = {
      requestId: randomUUID(),
      tool,
      input: json(input, MAX_TOOL_CHARS),
      at: this.#now().toISOString(),
    };
    return new Promise((resolvePermission) => {
      const pending: PendingRequest = {
        request,
        resolve: (result) =>
          resolvePermission(
            result.behavior === 'allow'
              ? { behavior: 'allow', updatedInput: input }
              : result,
          ),
      };
      live.pending.set(request.requestId, pending);
      signal.addEventListener(
        'abort',
        () =>
          this.#settle(live, pending, {
            behavior: 'deny',
            message: 'Cancelled.',
          }),
        { once: true },
      );
      this.#records.append(live.id, [
        {
          kind: 'permission',
          requestId: request.requestId,
          tool,
          answer: 'asked',
        },
      ]);
      this.#records.update(live.id, { status: 'waiting' });
      this.#records.announce(live.id);
    });
  }

  #settle(live: Live, pending: PendingRequest, result: PermissionResult): void {
    const { id } = live;
    if (live.pending.get(pending.request.requestId) !== pending) return;
    live.pending.delete(pending.request.requestId);
    pending.resolve(result);
    if (!this.#records.exists(id)) return;
    this.#records.append(id, [
      {
        kind: 'permission',
        requestId: pending.request.requestId,
        tool: pending.request.tool,
        answer: result.behavior === 'allow' ? 'allowed' : 'denied',
      },
    ]);
    if (
      live.pending.size === 0 &&
      this.#records.require(id).status === 'waiting'
    )
      this.#records.update(id, { status: 'running' });
    this.#records.announce(id);
  }

  /** Answers every pending permission request the same way. */
  #declineAll(live: Live, result: PermissionResult): void {
    for (const pending of live.pending.values())
      this.#settle(live, pending, result);
  }

  /** Ends a run that cannot go on; `live.error` says why. */
  #fail(live: Live): void {
    this.#declineAll(live, {
      behavior: 'deny',
      message: 'The run ended.',
      interrupt: true,
    });
    live.input.end();
    live.abort.abort();
  }

  #end(live: Live, why: 'stop' | 'shutdown'): void {
    live.ending = why;
    this.#declineAll(live, {
      behavior: 'deny',
      message: 'The user stopped the run.',
      interrupt: true,
    });
    live.input.end();
    live.abort.abort();
  }

  #userMessage(live: Live, text: string): SDKUserMessage {
    const uuid = randomUUID();
    live.unanswered.add(uuid);
    return {
      type: 'user',
      message: { role: 'user', content: text },
      parent_tool_use_id: null,
      uuid,
      origin: { kind: 'human' },
    };
  }
}
