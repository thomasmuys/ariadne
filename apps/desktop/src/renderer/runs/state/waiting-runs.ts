import type { AgentRun } from '@ariadne/contracts';
import { SeenQuestions } from '../../../run-notices/seen.ts';
import { RunList } from './run-list.ts';

/**
 * Runs waiting for the user's answer that they have not looked at yet, for
 * the badge on Agent runs. A run counts again when it asks something new.
 */
export class WaitingRuns {
  readonly #runs = new RunList();
  /** Questions the user has seen, in any window: see `questions`. */
  readonly #seen = new SeenQuestions();

  /** Takes a run if it is newer than the copy held. True when it changed. */
  put(run: AgentRun): boolean {
    return this.#runs.put(run);
  }

  /**
   * The user looked at run `id`: what it asks now no longer counts. Returns
   * the questions that were new to this list, for the other windows.
   */
  seen(id: string): string[] {
    const run = this.#runs.get(id);
    if (run?.status !== 'waiting') return [];
    const fresh = questions(run).filter((key) => !this.#seen.has(key));
    this.#seen.add(fresh);
    return fresh;
  }

  /** Questions seen elsewhere, such as in another window. */
  addSeen(keys: readonly string[]): void {
    this.#seen.add(keys);
  }

  /** How many runs wait on a question the user has not seen. */
  count(): number {
    return this.#runs
      .shown(undefined)
      .filter(
        (run) =>
          run.status === 'waiting' &&
          questions(run).some((key) => !this.#seen.has(key)),
      ).length;
  }
}

/** Keys for what a waiting run asks: its requests, or the run itself. */
function questions(run: AgentRun): string[] {
  return run.pending.length > 0
    ? run.pending.map((request) => request.requestId)
    : [run.id];
}
