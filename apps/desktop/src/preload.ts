import { contextBridge, ipcRenderer, webUtils } from 'electron';
import type { RendererIpc } from './bridge-ipc.ts';
import { createBridge } from './ipc.ts';

const ipc: RendererIpc = {
  invoke: (channel, ...args) => ipcRenderer.invoke(channel, ...args),
  send: (channel, ...args) => {
    ipcRenderer.send(channel, ...args);
  },
  on: (channel, listener) => ipcRenderer.on(channel, listener),
  off: (channel, listener) => ipcRenderer.off(channel, listener),
  pathForFile: (file) => webUtils.getPathForFile(file),
};

// The renderer's only way out: each feature's part of the bridge, over IPC.
contextBridge.exposeInMainWorld('ariadne', createBridge(ipc));
