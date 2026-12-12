import type { RunPermissionRequest, RunStatus } from '@ariadne/contracts';
import { randomUUID } from 'node:crypto';
import type { AgentEndpoint } from '../../agent-keys.ts';
import type { Env } from '../../ai/sign-in-folder.ts';
import type {
  Harness,
  HarnessProcess,
  HarnessSink,
  ToolAnswer,
} from '../harness/harness.ts';
import { askedBranch } from '../cloud/cloud-branch.ts';
import type { RunRecords, RunRow } from '../records/records.ts';
import {
  cap,
  json,
  MAX_ERROR_CHARS,
  MAX_TEXT_CHARS,
  MAX_TOOL_CHARS,
  thrownText,
} from '../records/text.ts';
import type { Runs } from '../tracker.ts';
import { tell } from './told.ts';
import {
  type InstructionsOf,
  type MemoriesOf,
  NO_MEMORIES,
  refused,
  type SharedOf,
  REMOVED_CONNECTION_TEXT,
  signedOutText,
  within,
} from './session-text.ts';
import type { LimitReport } from '../../usage/limit-reports.ts';
import type { UsageBatch } from '../../usage/reports.ts';
import type { UsageStore } from '../../usage/store.ts';

/** How long shutdown waits for runs to stop before marking them itself. */
const SHUTDOWN_WAIT_MS = 3_000;
/** How long `stop` waits for the agent to exit before it answers. */
const STOP_WAIT_MS = 5_000;
const INTERRUPTED_TEXT =
  'Ariadne stopped while this run was working. Reply to resume it.';

interface PendingRequest {
  request: RunPermissionRequest;
  resolve: (answer: ToolAnswer) => void;
}

/** A run whose agent is working now. */
interface Live {
  id: string;
  harness: Harness;
  /** Set right after the harness starts it. */
  process: HarnessProcess | undefined;
  pending: Map<string, PendingRequest>;
  /** Set when the run is being ended on purpose. */
  ending: 'stop' | 'shutdown' | undefined;
  /** The run's cost before this process started. */
  costBefore: number;
  /** The last turn's end, if any turn ended. */
  lastResult: { isError: boolean; text: string } | undefined;
  /** An error the agent reported, in words for the user. */
  error: string | undefined;
  /** Set once the run went to a cloud session. */
  handedOff: boolean;
  /** A limit reported reached during the current turn, by its window. */
  reachedLimit: string | undefined;
  /** The run as it started: who its tokens are counted for. */
  row: RunRow;
  done: Promise<void>;
}

/**
 * The agent processes of working runs, whatever their harness: starting
 * them, sending them the user's messages and answers, recording what they
 * do, and ending them.
 */
export class Sessions {
  readonly #records: RunRecords;
  readonly #tracker: Runs | undefined;
  readonly #harnessOf: (row: RunRow) => Harness;
  readonly #now: () => Date;
  readonly #onEnd: () => void;
  readonly #live = new Map<string, Live>();
  readonly #closed: () => boolean;
  readonly #envOf: (row: RunRow) => Env | undefined;
  readonly #namesIdentities: () => boolean;
  readonly #mcpOf: (row: RunRow) => AgentEndpoint | undefined;
  readonly #shutdownWaitMs: number;
  readonly #usage: UsageStore | undefined;
  readonly #instructionsOf: InstructionsOf;
  readonly #memoriesOf: MemoriesOf;
  readonly #sharedOf: SharedOf;

  constructor(options: {
    records: RunRecords;
    tracker: Runs | undefined;
    /** The harness a run works with: its agent's, or the cloud's. */
    harnessOf: (row: RunRow) => Harness;
    now: () => Date;
    /** True once the host is shutting down. */
    closed: () => boolean;
    /** Called after a run's agent exits and its end is recorded. */
    onEnd: () => void;
    /**
     * What the run's connection sets over its agent's environment (its
     * sign-in folder); undefined once that connection is removed.
     */
    envOf: (row: RunRow) => Env | undefined;
    /** Whether the user has more than one identity, to name it on errors. */
    namesIdentities?: () => boolean;
    /**
     * Ariadne's MCP server as the run reaches it as itself, when its
     * identity needs that; revoked once the agent exits.
     */
    mcpOf?: (row: RunRow) => AgentEndpoint | undefined;
    /** How long shutdown waits for runs to stop; tests shorten it. */
    shutdownWaitMs?: number | undefined;
    /** Where the tokens runs spend are kept. */
    usage?: UsageStore | undefined;
    /** The instructions of each run's project, read at each start. */
    instructions?: InstructionsOf | undefined;
    /** Both Memory pages for each run's project, read at each start. */
    memories?: MemoriesOf | undefined;
    /** Each run's project's shared folder, looked up at each start. */
    sharedOf?: SharedOf | undefined;
  }) {
    this.#records = options.records;
    this.#tracker = options.tracker;
    this.#harnessOf = options.harnessOf;
    this.#now = options.now;
    this.#onEnd = options.onEnd;
    this.#closed = options.closed;
    this.#envOf = options.envOf;
    this.#namesIdentities = options.namesIdentities ?? (() => false);
    this.#mcpOf = options.mcpOf ?? (() => undefined);
    this.#shutdownWaitMs = options.shutdownWaitMs ?? SHUTDOWN_WAIT_MS;
    this.#usage = options.usage;
    this.#instructionsOf = options.instructions ?? (() => undefined);
    this.#memoriesOf = options.memories ?? NO_MEMORIES;
    this.#sharedOf = options.sharedOf ?? (() => undefined);
  }

  /** Whether the run's agent is working now. */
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

  /** Starts the run's agent, resuming `sessionId` when given. */
  launch(row: RunRow, text: string, sessionId?: string): void {
    const live: Live = {
      id: row.id,
      harness: this.#harnessOf(row),
      process: undefined,
      pending: new Map(),
      ending: undefined,
      costBefore: row.costUsd ?? 0,
      lastResult: undefined,
      error: undefined,
      handedOff: false,
      reachedLimit: undefined,
      row,
      done: Promise.resolve(),
    };
    this.#live.set(row.id, live);
    const env = this.#envOf(row);
    const mcp = env === undefined ? undefined : this.#mcpOf(row);
    const cwd = row.workdir ?? row.folder;
    const telling =
      env === undefined
        ? undefined
        : tell(
            { row, text, resume: sessionId, harness: live.harness, cwd },
            {
              instructionsOf: this.#instructionsOf,
              memoriesOf: this.#memoriesOf,
              sharedOf: this.#sharedOf,
            },
            this.#now(),
          );
    if (telling?.told)
      this.#records.update(row.id, { told: JSON.stringify(telling.told) });
    for (const note of telling?.notes ?? []) this.#records.note(row.id, note);
    live.process =
      env === undefined
        ? refused(this.#sink(live), REMOVED_CONNECTION_TEXT)
        : this.#start(mcp, () =>
            live.harness.start(
              {
                cwd,
                model: row.model,
                permissionMode: row.permissionMode,
                text: telling?.text ?? text,
                instructions: telling?.instructions,
                sharedFolder: telling?.sharedFolder,
                resume: sessionId,
                cloudBranch: askedBranch(row),
                env,
                ...(mcp ? { mcp: { url: mcp.url, token: mcp.token } } : {}),
              },
              this.#sink(live),
            ),
          );
    const endWork = this.#tracker?.begin();
    live.done = this.#follow(live, live.process).finally(() => {
      mcp?.revoke();
      endWork?.();
    });
  }

  /** Starts the agent; a start that throws lets go of the run's key. */
  #start(
    mcp: AgentEndpoint | undefined,
    start: () => HarnessProcess,
  ): HarnessProcess {
    try {
      return start();
    } catch (error) {
      mcp?.revoke();
      throw error;
    }
  }

  /**
   * Sends a reply to a working run as its next message, declining pending
   * permission requests so the agent reads it. Waits for a run that is
   * finishing its last turn to exit. False when no run is working to take it.
   * With `note`, the stream shows that in place of the message.
   */
  async send(id: string, text: string, note?: string): Promise<boolean> {
    for (;;) {
      const live = this.#live.get(id);
      if (!live) return false;
      if (live.ending === undefined && live.process?.send(text)) {
        this.#declineAll(live, {
          allow: false,
          message: 'The user replied instead. Read their message.',
        });
        this.#records.append(id, [
          note === undefined
            ? { kind: 'user', text }
            : { kind: 'note', text: note },
        ]);
        return true;
      }
      // The agent is finishing its last turn: go on once it has exited.
      await live.done;
    }
  }

  /** Stops a working run, waiting a little for the agent to exit. */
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
        ? { allow: true }
        : {
            allow: false,
            message: answer.message?.trim() || 'The user said no.',
          },
    );
    return true;
  }

  /**
   * Ends every working run for shutdown (call once `closed` is true): each
   * becomes `interrupted`, and a reply later resumes it. Waits a little for
   * the agents to exit.
   */
  async close(): Promise<void> {
    const lives = [...this.#live.values()];
    for (const live of lives)
      if (live.ending === undefined) this.#end(live, 'shutdown');
    await within(
      Promise.allSettled(lives.map((live) => live.done)),
      this.#shutdownWaitMs,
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

  async #follow(live: Live, process: HarnessProcess): Promise<void> {
    let thrown: unknown;
    try {
      await process.done;
    } catch (error) {
      thrown = error;
    }
    if (this.#live.get(live.id) !== live) return; // Already cut off at shutdown.
    try {
      this.#declineAll(live, { allow: false, message: 'The run ended.' });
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
    if (status === 'failed')
      console.warn('[runs] an agent run failed', {
        run: live.id,
        harness: live.harness.name,
        error,
      });
    // A queued run's work waits for review once it stops working.
    const row = this.#records.require(live.id);
    const review = row.worktree !== null ? 'pending' : row.review;
    this.#records.update(live.id, {
      status,
      error:
        error &&
        signedOutText(error, row, live.harness.name, this.#namesIdentities()),
      endedAt: this.#now().toISOString(),
      review,
    });
    this.#records.announce(live.id);
  }

  /** How a run ended once its agent exited. */
  #outcome(
    live: Live,
    thrown: unknown,
  ): { status: RunStatus; error: string | null; note?: string } {
    const { name } = live.harness;
    if (live.ending === 'stop')
      return { status: 'stopped', error: null, note: 'Stopped.' };
    if (live.ending === 'shutdown')
      return { status: 'interrupted', error: null, note: INTERRUPTED_TEXT };
    if (live.error) return { status: 'failed', error: live.error };
    if (thrown !== undefined)
      return {
        status: 'failed',
        error: cap(`${name} stopped: ${thrownText(thrown)}`, MAX_ERROR_CHARS),
      };
    if (live.handedOff) return { status: 'cloud', error: null };
    if (!live.lastResult)
      return { status: 'failed', error: `${name} ended without finishing.` };
    if (live.lastResult.isError)
      return {
        status: 'failed',
        error: cap(live.lastResult.text || `${name} failed.`, MAX_ERROR_CHARS),
      };
    return { status: 'done', error: null };
  }

  /** What the run's harness reports through. */
  #sink(live: Live): HarnessSink {
    const { id } = live;
    // Once the run has ended, late messages from its agent change nothing.
    const gone = () => this.#live.get(id) !== live;
    return {
      session: (sessionId) => {
        if (!gone() && this.#records.require(id).sessionId !== sessionId)
          this.#records.update(id, { sessionId });
      },
      note: (text) => {
        if (!gone()) this.#records.note(id, text);
      },
      append: (events, files) => {
        if (!gone()) this.#records.append(id, events, files);
      },
      ask: (call) =>
        gone()
          ? Promise.resolve({ allow: false, message: 'The run ended.' })
          : this.#ask(live, call),
      turnEnded: (end) => {
        if (!gone()) this.#onTurnEnd(live, end);
      },
      // Tokens spent count even once the run has ended or was deleted.
      usage: (batch) => this.#recordUsage(live, batch),
      spending: (reports) => {
        if (gone()) return;
        try {
          this.#usage?.working(live.row.id, live.row.harness, reports);
        } catch (error) {
          console.error("[runs] could not show a run's usage", error);
        }
      },
      // A limit reached after the run ended still counts.
      limits: (reports) => this.#recordLimits(live, reports, !gone()),
      // Harnesses pass on what the agent said: keep it to a size worth storing.
      error: (text) => {
        live.error = cap(text, MAX_ERROR_CHARS);
      },
      fail: (text) => {
        live.error = cap(text, MAX_ERROR_CHARS);
        this.#limitStopped(live);
        this.#fail(live);
      },
      handedOff: (url) => {
        if (gone()) return;
        live.handedOff = true;
        this.#records.update(id, { cloudUrl: url });
      },
    };
  }

  #onTurnEnd(live: Live, end: Parameters<HarnessSink['turnEnded']>[0]): void {
    const { isError, turns, costUsd } = end;
    const text = cap(end.text, MAX_TEXT_CHARS);
    live.lastResult = { isError, text };
    // Only a turn that failed after reaching a limit was stopped by it.
    if (isError) this.#limitStopped(live);
    live.reachedLimit = undefined;
    // A turn that ended well outweighs errors the agent recovered from.
    if (!isError && live.ending === undefined) live.error = undefined;
    this.#records.append(live.id, [{ kind: 'result', text, isError, turns }]);
    if (costUsd !== undefined)
      this.#records.update(live.id, { costUsd: live.costBefore + costUsd });
    this.#records.announce(live.id);
  }

  #recordUsage(live: Live, batch: UsageBatch): void {
    const { row } = live;
    try {
      this.#usage?.record({
        ...batch,
        owner: {
          tool: row.harness,
          connection: row.connection ?? row.harness,
          identityId: row.identityId,
          projectId: row.projectId,
          runId: row.id,
        },
        // The agent names its session before its first turn ends.
        sessionId: this.#records.exists(row.id)
          ? this.#records.require(row.id).sessionId
          : row.sessionId,
      });
    } catch (error) {
      console.error("[runs] could not record a run's usage", error);
    }
  }

  #recordLimits(live: Live, reports: LimitReport[], working: boolean): void {
    const { row } = live;
    if (row.harness !== 'claude' && row.harness !== 'codex') return;
    const owner = { tool: row.harness, account: row.connection ?? row.harness };
    try {
      this.#usage?.limits.report(owner, reports);
    } catch (error) {
      console.error("[runs] could not record a run's limits", error);
    }
    // A limit reached after the run ended stopped nothing.
    const reached = reports.find((report) => report.status === 'reached');
    if (working && reached) live.reachedLimit = reached.window;
  }

  /** Counts the run as stopped by the limit its turn reached, if any. */
  #limitStopped(live: Live): void {
    const { row, reachedLimit } = live;
    if (reachedLimit === undefined) return;
    live.reachedLimit = undefined;
    if (row.harness !== 'claude' && row.harness !== 'codex') return;
    const owner = { tool: row.harness, account: row.connection ?? row.harness };
    try {
      this.#usage?.limits.stopped(owner, reachedLimit, row.id);
    } catch (error) {
      console.error('[runs] could not count a run stopped by a limit', error);
    }
  }

  /** Asks the user about a tool call and waits for the answer. */
  #ask(
    live: Live,
    call: { tool: string; input: unknown; signal?: AbortSignal | undefined },
  ): Promise<ToolAnswer> {
    const { tool, input, signal } = call;
    if (live.ending !== undefined || signal?.aborted)
      return Promise.resolve({ allow: false, message: 'The run ended.' });
    const request: RunPermissionRequest = {
      requestId: randomUUID(),
      tool,
      input: json(input, MAX_TOOL_CHARS),
      at: this.#now().toISOString(),
    };
    return new Promise((resolve) => {
      const pending: PendingRequest = { request, resolve };
      live.pending.set(request.requestId, pending);
      signal?.addEventListener(
        'abort',
        () =>
          this.#settle(live, pending, { allow: false, message: 'Cancelled.' }),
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

  #settle(live: Live, pending: PendingRequest, answer: ToolAnswer): void {
    const { id } = live;
    if (live.pending.get(pending.request.requestId) !== pending) return;
    live.pending.delete(pending.request.requestId);
    pending.resolve(answer);
    if (!this.#records.exists(id)) return;
    this.#records.append(id, [
      {
        kind: 'permission',
        requestId: pending.request.requestId,
        tool: pending.request.tool,
        answer: answer.allow ? 'allowed' : 'denied',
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
  #declineAll(live: Live, answer: ToolAnswer): void {
    for (const pending of live.pending.values())
      this.#settle(live, pending, answer);
  }

  /** Ends a run that cannot go on; `live.error` says why. */
  #fail(live: Live): void {
    this.#declineAll(live, {
      allow: false,
      message: 'The run ended.',
      interrupt: true,
    });
    live.process?.abort();
  }

  #end(live: Live, why: 'stop' | 'shutdown'): void {
    live.ending = why;
    this.#declineAll(live, {
      allow: false,
      message: 'The user stopped the run.',
      interrupt: true,
    });
    live.process?.end();
    live.process?.abort();
  }
}
