import type { RpcResult, RunEvent } from '@ariadne/contracts';
import type { RunsContext } from './context.ts';

/** One page of a run's events, as `runs.get` answers. */
export type RunPage = RpcResult<'runs.get'>;

export interface RunStream {
  /** Another run shows, or the view is left: drops loads on their way. */
  reset(): void;
  /** Loads the selected run; `failed` runs if that load fails. */
  open(failed: () => void): void;
  /** Events the host pushed for the run shown. */
  pushed(events: readonly RunEvent[]): void;
  /** Loads events after the last one shown, a page at a time. */
  catchUp(): Promise<void>;
  /** The host connection dropped: pushed events may have gaps. */
  markStale(): void;
}

interface RunStreamOptions {
  context: RunsContext;
  /** The id of the last event shown. */
  after(): number;
  /** Shows a page loaded for run `id`. */
  take(id: string, page: RunPage): void;
  /** Shows pushed events. */
  add(events: readonly RunEvent[]): void;
}

/**
 * Keeps the shown run's events complete: loads them page by page and takes
 * pushed ones only when nothing can be missing between them.
 */
export function createRunStream({
  context,
  after,
  take,
  add,
}: RunStreamOptions): RunStream {
  /** Bumped when the shown run changes; drops loads for another run. */
  let sequence = 0;
  /** The `sequence` of the catch-up in flight, if any. */
  let catching: number | undefined;
  /** Counts events pushed while catching up: load once more for them. */
  let pushedDuring = 0;
  /**
   * Set when the host connection drops: events Claude Code wrote meanwhile
   * were never pushed, so pushed events wait for a catch-up until one ends.
   */
  let stale = false;

  async function catchUp(): Promise<void> {
    if (!context.visible || context.selected === undefined) return;
    if (catching === sequence) {
      pushedDuring += 1;
      return;
    }
    const mine = sequence;
    catching = mine;
    const id = context.selected;
    try {
      for (;;) {
        const pushes = pushedDuring;
        const page = await context.api.call('runs.get', { id, after: after() });
        if (mine !== sequence) return;
        take(id, page);
        if (!page.more && pushedDuring === pushes) {
          if (context.connected) stale = false;
          return;
        }
      }
    } finally {
      if (catching === mine) catching = undefined;
    }
  }

  return {
    reset() {
      sequence += 1;
    },
    open(failed) {
      const mine = sequence;
      void catchUp().catch((error: unknown) => {
        if (mine === sequence) failed();
        context.onError(error);
      });
    },
    /**
     * While a load is on its way, pushed events may be newer than what it
     * brings, and taking them first would skip the ones between: the load
     * asks once more instead.
     */
    pushed(events) {
      if (catching === sequence) {
        pushedDuring += 1;
        return;
      }
      if (stale) {
        void catchUp().catch(context.onError);
        return;
      }
      add(events);
    },
    catchUp,
    markStale() {
      stale = true;
    },
  };
}
