import type { HostConnectionState } from './host-client.ts';

/** Channel on which the main process sends `HostConnectionState` to windows. */
export const HOST_STATE_CHANNEL = 'ariadne:host-state';
/** Channel a window uses to ask for the current state. */
export const GET_HOST_STATE_CHANNEL = 'ariadne:get-host-state';

/** What the preload exposes to the renderer as `window.ariadne`. */
export interface AriadneBridge {
  getHostState(): Promise<HostConnectionState>;
  onHostState(listener: (state: HostConnectionState) => void): () => void;
}
