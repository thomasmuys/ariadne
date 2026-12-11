import {
  LATEST_RUN_EVENTS,
  type RpcResult,
  type RunEvent,
} from '@ariadne/contracts';
import type { RunsContext } from './context.ts';
import { latestAnswer, type Asked } from '../../latest-answer.ts';

/** One page of a run's events, as `runs.get` answers. */
export type RunPage = RpcResult<'runs.get'>;

export interface RunStream {
  /** Another run shows, or the view is left: drops loads on their way. */
  reset(): void;
  /**
   * Loads the selected run from its newest events; `failed` runs if that
   * load fails.
   */
  open(failed: () => void): void;
  /** Events the host pushed for the run shown. */
  pushed(events: readonly RunEvent[]): void;
  /** Loads events after the last one shown, a page at a time. */
  catchUp(): Promise<void>;
  /** Loads the page before the first event shown, if there is one. */
  loadOlder(): Promise<void>;
  /** The host connection dropped: pushed events may have gaps. */
  markStale(): void;
}

interface RunStreamOptions {
  context: RunsContext;
  /** The id of the last event shown. */
  after(): number;
  /** The id of the first event shown, if any. */
  before(): number | undefined;
  /** Shows a page loaded for run `id`. */
  take(id: string, page: RunPage): void;
  /** Shows a page of events from before the first one shown. */
  takeOlder(page: RunPage): void;
  /** Shows pushed events. */
  add(events: readonly RunEvent[]): void;
}

/**
 * Keeps the shown run's events complete from its newest page on: loads them
 * page by page, takes pushed ones only when nothing can be missing between
 * them, and loads older pages when asked.
 */
export function createRunStream({
  context,
  after,
  before,
  take,
  takeOlder,
  add,
}: RunStreamOptions): RunStream {
  /** Dropped when the shown run changes, with the loads for the other run. */
  const runs = latestAnswer();
  /** The catch-up in flight, if any. */
  let catching: Asked | undefined;
  /** Counts events pushed while catching up: load once more for them. */
  let pushedDuring = 0;
  /**
   * Set when the host connection drops: events Claude Code wrote meanwhile
   * were never pushed, so pushed events wait for a catch-up until one ends.
   */
  let stale = false;
  /** Whether the host has events from before the first one shown. */
  let older = false;
  /** The older page in flight, if any. */
  let loadingOlder: Asked | undefined;
  /** Whether `load` is still on its way for the run shown now. */
  const forShownRun = (load: Asked | undefined) =>
    load !== undefined && !load.stale();

  /**
   * Loads what is missing at the end, starting with the newest page when
   * `newest`: a long run then shows at once.
   */
  async function catchUp(newest = false): Promise<void> {
    if (!context.visible || context.selected === undefined) return;
    if (forShownRun(catching)) {
      pushedDuring += 1;
      return;
    }
    const mine = runs.last();
    catching = mine;
    const id = context.selected;
    try {
      if (newest) {
        const pushes = pushedDuring;
        const page = await context.api.call('runs.get', {
          id,
          before: LATEST_RUN_EVENTS,
        });
        if (mine.stale()) return;
        older = page.more;
        take(id, page);
        if (pushedDuring === pushes) {
          if (context.connected) stale = false;
          return;
        }
      }
      for (;;) {
        const pushes = pushedDuring;
        const page = await context.api.call('runs.get', { id, after: after() });
        if (mine.stale()) return;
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

  async function loadOlder(): Promise<void> {
    const first = before();
    const id = context.selected;
    if (!older || forShownRun(loadingOlder) || first === undefined) return;
    // Offline it would fail on every scroll; the catch-up on reconnecting
    // shows a page, and the view asks again then.
    if (!context.visible || !context.connected || id === undefined) return;
    const mine = runs.last();
    loadingOlder = mine;
    try {
      const page = await context.api.call('runs.get', { id, before: first });
      if (mine.stale()) return;
      older = page.more;
      // Done before the page shows, so it may ask for the next one.
      loadingOlder = undefined;
      takeOlder(page);
    } finally {
      if (loadingOlder === mine) loadingOlder = undefined;
    }
  }

  return {
    reset() {
      runs.drop();
      older = false;
    },
    open(failed) {
      const mine = runs.last();
      void catchUp(true).catch((error: unknown) => {
        if (!mine.stale()) failed();
        context.onError(error);
      });
    },
    /**
     * While a load is on its way, pushed events may be newer than what it
     * brings, and taking them first would skip the ones between: the load
     * asks once more instead.
     */
    pushed(events) {
      if (forShownRun(catching)) {
        pushedDuring += 1;
        return;
      }
      if (stale) {
        void catchUp().catch(context.onError);
        return;
      }
      add(events);
    },
    catchUp: () => catchUp(),
    loadOlder,
    markStale() {
      stale = true;
    },
  };
}
