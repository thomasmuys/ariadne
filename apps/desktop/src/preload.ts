import { contextBridge, ipcRenderer } from 'electron';
import type { HostConnectionState } from './host-client.ts';
import {
  GET_HOST_STATE_CHANNEL,
  HOST_STATE_CHANNEL,
  type AriadneBridge,
} from './ipc.ts';

/** The only API the renderer gets: read and follow the host connection state. */
const bridge: AriadneBridge = {
  getHostState: () =>
    ipcRenderer.invoke(GET_HOST_STATE_CHANNEL) as Promise<HostConnectionState>,
  onHostState(listener) {
    const handler = (_event: unknown, state: HostConnectionState) =>
      listener(state);
    ipcRenderer.on(HOST_STATE_CHANNEL, handler);
    return () => ipcRenderer.off(HOST_STATE_CHANNEL, handler);
  },
};

contextBridge.exposeInMainWorld('ariadne', bridge);
