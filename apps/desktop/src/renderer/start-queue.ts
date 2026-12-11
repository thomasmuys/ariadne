import type { HostApi } from '../host-channels.ts';
import type { RendererMethod } from '../ipc.ts';

type Call = HostApi['call'];

/**
 * The host calls that draw the sidebar and open Home or a page when a
 * window starts. The host answers calls one after another, so every other
 * call a view makes while the window starts waits until these are answered
 * (#869): a mail list or a run list asked for first would hold the page
 * tree back.
 */
export const START_METHODS: ReadonlySet<RendererMethod> = new Set([
  'projects.list',
  'pages.list',
  'daily.list',
  'shortcuts.list',
  'pages.load',
]);

/**
 * Longest a call waits for the start, for a window that never gets that
 * far (no host to connect to): then it goes out and fails as it would.
 */
export const START_WAIT_MS = 5000;

export interface StartQueue {
  /** `call` for the window: the start's own calls go at once, others wait for it. */
  readonly call: Call;
  /** `call` that always waits for the start, for a view that fills in after it (Home). */
  readonly later: Call;
  /** The sidebar and Home are usable (or could not be): let the waiting calls go, in order. */
  started(): void;
}

/** Holds back a window's host calls that can wait until it has started. */
export function createStartQueue(
  call: Call,
  waitMs: number = START_WAIT_MS,
): StartQueue {
  let open = false;
  const waiting: (() => void)[] = [];
  const timer = setTimeout(started, waitMs);

  function started(): void {
    if (open) return;
    open = true;
    clearTimeout(timer);
    for (const go of waiting.splice(0)) go();
  }

  const later: Call = (method, params) =>
    open
      ? call(method, params)
      : new Promise<void>((resolve) => waiting.push(resolve)).then(() =>
          call(method, params),
        );

  return {
    call: (method, params) =>
      START_METHODS.has(method) ? call(method, params) : later(method, params),
    later,
    started,
  };
}
