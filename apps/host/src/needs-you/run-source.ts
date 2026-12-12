import {
  FAILED_RUN_DAYS,
  failedSince,
  runNeedsYou,
  type AgentRun,
  type NeedsYouAnswer,
  type NeedsYouDraft,
} from '@ariadne/contracts';
import type { AgentRuns } from '../runs/runs.ts';
import type { NeedsYouSource } from './source.ts';

/** What the runs source needs of agent runs. */
export type RunsForNeedsYou = Pick<
  AgentRuns,
  'needingUser' | 'get' | 'onChange' | 'answer'
>;

const DAY_MS = 24 * 60 * 60 * 1000;
/** Node's timers take at most about 24.8 days. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/**
 * Agent runs as a Needs you source: permission prompts, work to review and
 * recent failures, as `runNeedsYou` in contracts reads them from each run.
 * A failure leaves after `FAILED_RUN_DAYS` on its own, so a timer reports
 * the run then.
 */
export class RunSource implements NeedsYouSource {
  readonly #runs: RunsForNeedsYou;
  readonly #now: () => Date;
  readonly #listeners: ((scope: string, items: NeedsYouDraft[]) => void)[] = [];
  #expiry: { runId: string; at: number; timer: NodeJS.Timeout } | undefined;
  readonly #stop: () => void;

  constructor(runs: RunsForNeedsYou, now: () => Date) {
    this.#runs = runs;
    this.#now = now;
    this.#stop = runs.onChange((change) => {
      if (change.kind === 'run') this.#report(change.run);
    });
  }

  list(now: Date): NeedsYouDraft[] {
    const runs = this.#runs.needingUser(failedSince(now));
    this.#watchExpiry(runs);
    return runs.flatMap((run) => runNeedsYou(run, now));
  }

  find(key: string, now: Date): NeedsYouDraft | undefined {
    const runId = /^(?:permission|review|failed):([0-9a-f-]{36})(?::|$)/.exec(
      key,
    )?.[1];
    if (runId === undefined) return undefined;
    let run: AgentRun;
    try {
      run = this.#runs.get(runId);
    } catch {
      // No such run: the key names nothing that waits.
      return undefined;
    }
    return runNeedsYou(run, now).find((item) => item.key === key);
  }

  scopeOf(item: NeedsYouDraft): string {
    return runScope(item.runId ?? '');
  }

  onChange(listener: (scope: string, items: NeedsYouDraft[]) => void): void {
    this.#listeners.push(listener);
  }

  answer(item: NeedsYouDraft, answer: NeedsYouAnswer): boolean {
    if (item.kind !== 'permission' || item.runId === null) return false;
    return this.#runs.answer(
      item.runId,
      item.requestId,
      answer.allow,
      answer.message,
    );
  }

  close(): void {
    this.#stop();
    clearTimeout(this.#expiry?.timer);
    this.#expiry = undefined;
  }

  #report(run: AgentRun): void {
    const items = runNeedsYou(run, this.#now());
    for (const listener of this.#listeners) listener(runScope(run.id), items);
    if (items.some((item) => item.kind === 'failed')) this.#watchExpiry([run]);
  }

  /**
   * Keeps one timer for the failure among `runs` that leaves first, unless
   * one already waits for an earlier one.
   */
  #watchExpiry(runs: readonly AgentRun[]): void {
    let next: { runId: string; at: number } | undefined;
    for (const run of runs) {
      if (run.status !== 'failed') continue;
      const at =
        Date.parse(run.endedAt ?? run.updatedAt) + FAILED_RUN_DAYS * DAY_MS;
      if (next === undefined || at < next.at) next = { runId: run.id, at };
    }
    if (next === undefined) return;
    if (this.#expiry !== undefined && this.#expiry.at <= next.at) return;
    clearTimeout(this.#expiry?.timer);
    const { runId, at } = next;
    const timer = setTimeout(
      () => {
        this.#expiry = undefined;
        this.#reportById(runId);
        // The next failure to leave, if any.
        this.list(this.#now());
      },
      Math.min(Math.max(at - this.#now().getTime(), 0) + 1, MAX_TIMER_MS),
    );
    timer.unref();
    this.#expiry = { runId, at, timer };
  }

  #reportById(runId: string): void {
    try {
      this.#report(this.#runs.get(runId));
    } catch {
      // The run is gone; nothing of it waits.
    }
  }
}

/** The scope of a run's items. */
export function runScope(runId: string): string {
  return `run:${runId}`;
}
