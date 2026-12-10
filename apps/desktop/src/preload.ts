import { contextBridge, ipcRenderer } from 'electron';
import type { HostEvent } from '@ariadne/contracts';
import type { HostConnectionState } from './host-client.ts';
import type { UpdateState } from './update-state.ts';
import type {
  CaptureShortcutState,
  SetCaptureShortcutResult,
} from './capture-shortcut.ts';
import type { ThemeSource } from './theme.ts';
import type { BrowserState, PageClip } from './browser-tabs/browser-state.ts';
import {
  CAPTURE_SHORTCUT_CHANNEL,
  CLOSE_CAPTURE_CHANNEL,
  GET_CAPTURE_SHORTCUT_CHANNEL,
  OPEN_CAPTURE_CHANNEL,
  SET_CAPTURE_SHORTCUT_CHANNEL,
  FLUSH_CHANNEL,
  FLUSHED_CHANNEL,
  OPEN_EXTERNAL_CHANNEL,
  PICK_FOLDERS_CHANNEL,
  OPEN_FOLDER_CHANNEL,
  GET_HOST_STATE_CHANNEL,
  HOST_EVENT_CHANNEL,
  HOST_STATE_CHANNEL,
  RPC_CHANNEL,
  GET_UPDATE_STATE_CHANNEL,
  UPDATE_ACTION_CHANNEL,
  UPDATE_STATE_CHANNEL,
  UPDATE_TOKEN_CHANNEL,
  WATCH_PAGES_CHANNEL,
  WATCH_RUNS_CHANNEL,
  GET_THEME_CHANNEL,
  SET_THEME_CHANNEL,
  THEME_CHANNEL,
  BROWSER_ACTION_CHANNEL,
  BROWSER_CLIP_CHANNEL,
  BROWSER_FOCUS_ADDRESS_CHANNEL,
  BROWSER_STATE_CHANNEL,
  GET_BROWSER_STATE_CHANNEL,
  type AriadneBridge,
} from './ipc.ts';

/**
 * Every view follows host events: one IPC listener hands each event to all
 * of them, so the channel never passes Node's limit of ten listeners.
 */
const hostEventListeners = new Set<(event: HostEvent) => void>();
ipcRenderer.on(HOST_EVENT_CHANNEL, (_event: unknown, event: HostEvent) => {
  for (const listener of hostEventListeners) listener(event);
});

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
  pickFolders: () =>
    ipcRenderer.invoke(PICK_FOLDERS_CHANNEL) as Promise<string[]>,
  openFolder: (path) =>
    ipcRenderer.invoke(OPEN_FOLDER_CHANNEL, path) as Promise<void>,
  watchPages: (ids) => ipcRenderer.send(WATCH_PAGES_CHANNEL, [...ids]),
  watchRuns: (ids) => ipcRenderer.send(WATCH_RUNS_CHANNEL, [...ids]),
  onHostEvent(listener) {
    hostEventListeners.add(listener);
    return () => hostEventListeners.delete(listener);
  },
  closeCapture: () => ipcRenderer.send(CLOSE_CAPTURE_CHANNEL),
  openCapture: () => ipcRenderer.send(OPEN_CAPTURE_CHANNEL),
  getCaptureShortcut: () =>
    ipcRenderer.invoke(
      GET_CAPTURE_SHORTCUT_CHANNEL,
    ) as Promise<CaptureShortcutState>,
  onCaptureShortcut(listener) {
    const handler = (_event: unknown, state: CaptureShortcutState) =>
      listener(state);
    ipcRenderer.on(CAPTURE_SHORTCUT_CHANNEL, handler);
    return () => ipcRenderer.off(CAPTURE_SHORTCUT_CHANNEL, handler);
  },
  setCaptureShortcut: (accelerator) =>
    ipcRenderer.invoke(
      SET_CAPTURE_SHORTCUT_CHANNEL,
      accelerator,
    ) as Promise<SetCaptureShortcutResult>,
  getTheme: () => ipcRenderer.invoke(GET_THEME_CHANNEL) as Promise<ThemeSource>,
  onTheme(listener) {
    const handler = (_event: unknown, theme: ThemeSource) => listener(theme);
    ipcRenderer.on(THEME_CHANNEL, handler);
    return () => ipcRenderer.off(THEME_CHANNEL, handler);
  },
  setTheme: (theme) =>
    ipcRenderer.invoke(SET_THEME_CHANNEL, theme) as Promise<void>,
  getUpdateState: () =>
    ipcRenderer.invoke(GET_UPDATE_STATE_CHANNEL) as Promise<
      UpdateState | undefined
    >,
  onUpdateState(listener) {
    const handler = (_event: unknown, state: UpdateState) => listener(state);
    ipcRenderer.on(UPDATE_STATE_CHANNEL, handler);
    return () => ipcRenderer.off(UPDATE_STATE_CHANNEL, handler);
  },
  checkForUpdates: () =>
    ipcRenderer.invoke(UPDATE_ACTION_CHANNEL, 'check') as Promise<void>,
  updateNow: () =>
    ipcRenderer.invoke(UPDATE_ACTION_CHANNEL, 'update') as Promise<void>,
  setUpdateToken: (token) =>
    ipcRenderer.invoke(UPDATE_TOKEN_CHANNEL, token) as Promise<void>,
  getBrowserState: () =>
    ipcRenderer.invoke(GET_BROWSER_STATE_CHANNEL) as Promise<BrowserState>,
  onBrowserState(listener) {
    const handler = (_event: unknown, state: BrowserState) => listener(state);
    ipcRenderer.on(BROWSER_STATE_CHANNEL, handler);
    return () => ipcRenderer.off(BROWSER_STATE_CHANNEL, handler);
  },
  browserAction: (action) =>
    ipcRenderer.invoke(BROWSER_ACTION_CHANNEL, action) as Promise<void>,
  onBrowserFocusAddress(listener) {
    const handler = () => listener();
    ipcRenderer.on(BROWSER_FOCUS_ADDRESS_CHANNEL, handler);
    return () => ipcRenderer.off(BROWSER_FOCUS_ADDRESS_CHANNEL, handler);
  },
  readClip: (request) =>
    ipcRenderer.invoke(BROWSER_CLIP_CHANNEL, request) as Promise<PageClip>,
  onFlushRequest(flush) {
    ipcRenderer.on(FLUSH_CHANNEL, () => {
      void flush()
        .catch(() => false)
        .then((saved) => ipcRenderer.send(FLUSHED_CHANNEL, saved));
    });
  },
};

contextBridge.exposeInMainWorld('ariadne', bridge);
