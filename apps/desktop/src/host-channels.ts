import type { HostEvent, RpcInput, RpcResult } from '@ariadne/contracts';
import { listen, type RendererIpc } from './bridge-ipc.ts';
import type { HostConnectionState } from './host-client.ts';
import type { RendererMethod } from './ipc.ts';

/** Channel on which the main process sends `HostConnectionState` to windows. */
export const HOST_STATE_CHANNEL = 'ariadne:host-state';
/** Channel a window uses to ask for the current state. */
export const GET_HOST_STATE_CHANNEL = 'ariadne:get-host-state';
/** Channel a window uses to call a host method through the main process. */
export const RPC_CHANNEL = 'ariadne:rpc';
/** Main asks a closing window to save pending edits; the window answers on FLUSHED. */
export const FLUSH_CHANNEL = 'ariadne:flush';
export const FLUSHED_CHANNEL = 'ariadne:flushed';
/** A window tells main which pages it has open. */
export const WATCH_PAGES_CHANNEL = 'ariadne:watch-pages';
/** A window tells main which agent runs it shows. */
export const WATCH_RUNS_CHANNEL = 'ariadne:watch-runs';
/** Main passes on changes made elsewhere (`HostEvent`). */
export const HOST_EVENT_CHANNEL = 'ariadne:host-event';

/** The host connection, as a window sees it through the main process. */
export interface HostApi {
  getHostState(): Promise<HostConnectionState>;
  onHostState(listener: (state: HostConnectionState) => void): () => void;
  call<M extends RendererMethod>(
    method: M,
    params?: RpcInput<M>,
  ): Promise<RpcResult<M>>;
  /**
   * Registers the function that saves pending edits before the window closes.
   * It resolves to false when some edits could not be saved.
   */
  onFlushRequest(flush: () => Promise<boolean>): void;
  /** Asks to hear about changes to these pages made by other clients. */
  watchPages(ids: readonly string[]): void;
  /** Asks for the events of these agent runs as they happen. */
  watchRuns(ids: readonly string[]): void;
  /** Calls `listener` for changes made elsewhere. Returns an unsubscribe function. */
  onHostEvent(listener: (event: HostEvent) => void): () => void;
}

export function hostApi(ipc: RendererIpc): HostApi {
  // Every view follows host events: one IPC listener hands each event to all
  // of them, so the channel never passes Node's limit of ten listeners.
  const hostEventListeners = new Set<(event: HostEvent) => void>();
  listen<HostEvent>(ipc, HOST_EVENT_CHANNEL, (event) => {
    for (const listener of hostEventListeners) listener(event);
  });
  return {
    getHostState: () =>
      ipc.invoke(GET_HOST_STATE_CHANNEL) as Promise<HostConnectionState>,
    onHostState: (listener) => listen(ipc, HOST_STATE_CHANNEL, listener),
    call: (method, params) => ipc.invoke(RPC_CHANNEL, method, params) as never,
    watchPages: (ids) => ipc.send(WATCH_PAGES_CHANNEL, [...ids]),
    watchRuns: (ids) => ipc.send(WATCH_RUNS_CHANNEL, [...ids]),
    onHostEvent(listener) {
      hostEventListeners.add(listener);
      return () => hostEventListeners.delete(listener);
    },
    onFlushRequest(flush) {
      ipc.on(FLUSH_CHANNEL, () => {
        void flush()
          .catch(() => false)
          .then((saved) => ipc.send(FLUSHED_CHANNEL, saved));
      });
    },
  };
}
