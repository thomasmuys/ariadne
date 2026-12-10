import type { AgentRun } from '@ariadne/contracts';

/** A desktop notification about one run. */
export interface RunNotice {
  runId: string;
  title: string;
  body: string;
}

/** Longest notification body; the system cuts it shorter anyway. */
const MAX_BODY_CHARS = 200;

interface Seen {
  /** What the run last asked of the user, if anything. */
  key: string | undefined;
  updatedAt: string;
}

/**
 * Decides which run changes deserve a desktop notification: a run starts
 * waiting for an answer, finishes or fails. Each of those is told once, even
 * when the host reports the run again for something else (a review, a pull
 * request), and runs that already were so when the app connected stay quiet.
 */
export class RunNotices {
  readonly #seen = new Map<string, Seen>();
  #seeded = false;

  /** Takes the runs as they are now, without telling about any of them. */
  seed(runs: readonly AgentRun[]): void {
    for (const run of runs) {
      const known = this.#seen.get(run.id);
      // A pushed change may have overtaken the list on its way.
      if (known && known.updatedAt > run.updatedAt) continue;
      this.#seen.set(run.id, { key: noticeKey(run), updatedAt: run.updatedAt });
    }
    this.#seeded = true;
  }

  /** The notice a changed run calls for, if any. */
  next(run: AgentRun): RunNotice | undefined {
    const known = this.#seen.get(run.id);
    if (known && known.updatedAt > run.updatedAt) return undefined;
    const key = noticeKey(run);
    this.#seen.set(run.id, { key, updatedAt: run.updatedAt });
    if (key === undefined || key === known?.key) return undefined;
    // Before the first list, an unknown run may be one that long finished.
    if (!known && !this.#seeded) return undefined;
    return describe(run);
  }
}

/**
 * What the run asks of the user now, as a key that changes each time it asks
 * anew: a newer permission request (not an older one left after an answer),
 * or another turn that ended.
 */
function noticeKey(run: AgentRun): string | undefined {
  if (run.status === 'waiting')
    return `waiting:${run.pending.at(-1)?.requestId ?? ''}`;
  if (run.status === 'done' || run.status === 'failed')
    return `${run.status}:${run.endedAt ?? run.updatedAt}`;
  return undefined;
}

function describe(run: AgentRun): RunNotice {
  const { id: runId, title } = run;
  if (run.status === 'waiting') {
    const tool = run.pending.at(-1)?.tool;
    return {
      runId,
      title: 'An agent run needs you',
      body: shorten(tool ? `${title}: wants to use ${tool}` : title),
    };
  }
  if (run.status === 'failed') {
    return {
      runId,
      title: 'An agent run failed',
      body: shorten(run.error ? `${title}: ${run.error}` : title),
    };
  }
  return { runId, title: 'An agent run finished', body: shorten(title) };
}

function shorten(text: string): string {
  return text.length > MAX_BODY_CHARS
    ? `${text.slice(0, MAX_BODY_CHARS - 1)}…`
    : text;
}
