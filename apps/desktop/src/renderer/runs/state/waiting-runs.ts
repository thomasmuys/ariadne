import type { AgentRun } from '@ariadne/contracts';
import { RunList } from './run-list.ts';

/**
 * Runs waiting for the user's answer that they have not looked at yet, for
 * the badge on Agent runs. A run counts again when it asks something new.
 */
export class WaitingRuns {
  readonly #runs = new RunList();
  /** Questions the user has seen: permission request ids. */
  readonly #seen = new Set<string>();

  /** Takes a run if it is newer than the copy held. True when it changed. */
  put(run: AgentRun): boolean {
    return this.#runs.put(run);
  }

  /** The user looked at run `id`: what it asks now no longer counts. */
  seen(id: string): void {
    const run = this.#runs.get(id);
    if (run?.status === 'waiting')
      for (const key of questions(run)) this.#seen.add(key);
  }

  /** How many runs wait on a question the user has not seen. */
  count(): number {
    const asked = this.#runs
      .shown(undefined)
      .filter((run) => run.status === 'waiting');
    // Answered questions never come back: forget them.
    const open = new Set(asked.flatMap(questions));
    for (const key of this.#seen) if (!open.has(key)) this.#seen.delete(key);
    return asked.filter((run) =>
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
