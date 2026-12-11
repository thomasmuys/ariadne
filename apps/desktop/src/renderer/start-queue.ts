import type { HostApi } from '../host-channels.ts';
import type { RendererMethod } from '../ipc.ts';

type Call = HostApi['call'];

/**
 * The host calls that draw the sidebar when a window starts. The host
 * answers calls one after another, so every other call a view makes while
 * the window starts waits until the page tree is drawn (#869): a mail list
 * or a run list asked for first would hold the tree back.
 */
export const START_METHODS: ReadonlySet<RendererMethod> = new Set([
  'projects.list',
  'pages.list',
  'daily.list',
  'shortcuts.list',
]);

/**
 * Longest a call waits for the start, counted again from the start's first
 * call, for a window that never gets that far (no host to connect to, a
 * list that failed): then it goes out and fails as it would.
 */
export const START_WAIT_MS = 5000;

/** Performance marks for how the queue opened: the tree drawn, or the wait ran out. */
export const START_OPENED = 'ariadne:start-opened';
export const START_TIMED_OUT = 'ariadne:start-timed-out';

export interface StartQueue<Bridge extends { call: Call }> {
  /** The window's bridge: the start's own calls go at once, others wait for it. */
  readonly api: Bridge;
  /** `call` that always waits for the start, for a view that fills in after it (Home). */
  readonly later: Call;
  /** The page tree is drawn: let the waiting calls go, in order. */
  started(): void;
  /**
   * `listener`, which also lets the waiting calls go: for the event that
   * says the page tree is drawn (the sidebar's `onPagesChanged`).
   */
  openOn(listener: () => void): () => void;
}

/** Holds back a window's host calls that can wait until it has started. */
export function createStartQueue<Bridge extends { call: Call }>(
  bridge: Bridge,
  waitMs: number = START_WAIT_MS,
): StartQueue<Bridge> {
  const { call } = bridge;
  let open = false;
  const waiting: (() => void)[] = [];
  let timer = setTimeout(timedOut, waitMs);
  let connected = false;

  /**
   * No tree by now: no host, a list that failed, or a call the tree needs
   * that START_METHODS leaves out. Say so (the benchmark reads the mark),
   * then let them go.
   */
  function timedOut(): void {
    if (waiting.length > 0)
      console.warn(
        `[start] ${waiting.length} host calls waited ${waitMs} ms for a start that did not finish`,
      );
    performance.mark(START_TIMED_OUT);
    started();
  }

  function started(): void {
    if (open) return;
    open = true;
    clearTimeout(timer);
    performance.mark(START_OPENED);
    for (const go of waiting.splice(0)) go();
  }

  const later: Call = (method, params) =>
    open
      ? call(method, params)
      : new Promise<void>((resolve) => waiting.push(resolve)).then(() =>
          call(method, params),
        );

  const startCall: Call = (method, params) => {
    if (!START_METHODS.has(method)) return later(method, params);
    // The start's first call means the host answers: a slow host start
    // (a first launch, an update) does not count against the wait.
    if (!connected && !open) {
      connected = true;
      clearTimeout(timer);
      timer = setTimeout(timedOut, waitMs);
    }
    return call(method, params);
  };
  return {
    api: { ...bridge, call: startCall },
    later,
    started,
    openOn: (listener) => () => {
      started();
      listener();
    },
  };
}
