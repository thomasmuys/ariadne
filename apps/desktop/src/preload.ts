import { contextBridge, ipcRenderer } from 'electron';
import type { HostEvent } from '@ariadne/contracts';
import type { HostConnectionState } from './host-client.ts';
import {
  CLOSE_CAPTURE_CHANNEL,
  FLUSH_CHANNEL,
  FLUSHED_CHANNEL,
  OPEN_EXTERNAL_CHANNEL,
  GET_HOST_STATE_CHANNEL,
  HOST_EVENT_CHANNEL,
  HOST_STATE_CHANNEL,
  RPC_CHANNEL,
  WATCH_PAGES_CHANNEL,
  type AriadneBridge,
} from './ipc.ts';

/**
 * The renderer's only way out: follow the host connection, call the page
 * methods through the main process, and save before the window closes.
 */
const bridge: AriadneBridge = {
  getHostState: () =>
    ipcRenderer.invoke(GET_HOST_STATE_CHANNEL) as Promise<HostConnectionState>,
  onHostState(listener) {
    const handler = (_event: unknown, state: HostConnectionState) =>
      listener(state);
    ipcRenderer.on(HOST_STATE_CHANNEL, handler);
    return () => ipcRenderer.off(HOST_STATE_CHANNEL, handler);
  },
  call: (method, params) =>
    ipcRenderer.invoke(RPC_CHANNEL, method, params) as never,
  openExternal: (url) =>
    ipcRenderer.invoke(OPEN_EXTERNAL_CHANNEL, url) as Promise<void>,
  watchPages: (ids) => ipcRenderer.send(WATCH_PAGES_CHANNEL, [...ids]),
  onHostEvent(listener) {
    const handler = (_event: unknown, event: HostEvent) => listener(event);
    ipcRenderer.on(HOST_EVENT_CHANNEL, handler);
    return () => ipcRenderer.off(HOST_EVENT_CHANNEL, handler);
  },
  closeCapture: () => ipcRenderer.send(CLOSE_CAPTURE_CHANNEL),
  onFlushRequest(flush) {
    ipcRenderer.on(FLUSH_CHANNEL, () => {
      void flush()
        .catch(() => false)
        .then((saved) => ipcRenderer.send(FLUSHED_CHANNEL, saved === true));
    });
  },
};

contextBridge.exposeInMainWorld('ariadne', bridge);
