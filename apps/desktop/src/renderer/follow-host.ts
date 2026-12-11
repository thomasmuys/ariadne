import type { HostEvent } from '@ariadne/contracts';
import type { HostConnectionState } from '../host-client.ts';
import type { AriadneBridge } from '../ipc.ts';

export type FollowHostApi = Pick<
  AriadneBridge,
  'getHostState' | 'onHostEvent' | 'onHostState'
>;

export interface FollowHostOptions {
  /** Asks the host for what the view shows. */
  load: () => void;
  /** Host events after which `load` runs again. */
  events?: readonly HostEvent['event'][];
  /** Reading the connection state failed. */
  onError?: (error: unknown) => void;
}

export interface HostFollower {
  /** True while the host is connected, as last heard. */
  connected(): boolean;
}

/**
 * Runs `load` once the host is connected, again on every connect, and after
 * each of `events`. A window can open before the first connection, and a call
 * made then fails with "Not connected to the host" (issue #512).
 */
export function followHost(
  api: FollowHostApi,
  { load, events = [], onError = () => undefined }: FollowHostOptions,
): HostFollower {
  /** A state heard from main is newer than the answer to `getHostState`. */
  let heard = false;
  let connected = false;
  const loadIfConnected = (state: HostConnectionState) => {
    connected = state.status === 'connected';
    if (connected) load();
  };
  api.onHostEvent((event) => {
    if (events.includes(event.event)) load();
  });
  api.onHostState((state) => {
    heard = true;
    loadIfConnected(state);
  });
  api.getHostState().then((state) => {
    if (!heard) loadIfConnected(state);
  }, onError);
  return { connected: () => connected };
}

/**
 * Opens what main asks a window to show after a click on a notification (a
 * task, a meeting). A window opened for the click hears of it before it
 * connects to the host, so it waits until then; the last ask wins.
 */
export function openWhenConnected<T>(
  api: FollowHostApi,
  listen: (listener: (value: T) => void) => void,
  open: (value: T) => void,
): void {
  let pending: { value: T } | undefined;
  const host = followHost(api, {
    load: () => {
      const asked = pending;
      pending = undefined;
      if (asked) open(asked.value);
    },
  });
  listen((value) => {
    if (host.connected()) open(value);
    else pending = { value };
  });
}

/** How long to wait before each new try of a load that failed. */
const RETRY_DELAYS_MS: readonly number[] = [1000, 3000, 10_000, 30_000];

interface RetryOptions {
  /** False once the load is no longer wanted (the connection it was for ended). */
  wanted: () => boolean;
  /** Hears the error once every try has failed. */
  onError: (error: unknown) => void;
  delaysMs?: readonly number[];
  wait?: (ms: number) => Promise<void>;
}

/**
 * Runs `load`, and again after each failure while it is still wanted, a
 * little later each time. A load made on connect otherwise stays failed until
 * the next reconnect: the first launch of an update held the app's main
 * process for half a minute, every call timed out, and the sidebar showed no
 * projects or pages until a restart. Never rejects: the last error goes to
 * `onError`, and a load no longer wanted ends quietly.
 */
export async function retryWhileWanted(
  load: () => Promise<unknown>,
  {
    wanted,
    onError,
    delaysMs = RETRY_DELAYS_MS,
    wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  }: RetryOptions,
): Promise<void> {
  for (let tried = 0; ; tried += 1) {
    try {
      await load();
      return;
    } catch (error) {
      if (!wanted()) return;
      const delay = delaysMs[tried];
      if (delay === undefined) {
        onError(error);
        return;
      }
      console.warn('[host] a load failed; trying again', error);
      await wait(delay);
      if (!wanted()) return;
    }
  }
}
