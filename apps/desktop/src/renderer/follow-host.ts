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
