import { contextBridge, ipcRenderer } from 'electron';
import { createBridge } from './ipc.ts';

// The renderer's only way out: each feature's part of the bridge, over IPC.
contextBridge.exposeInMainWorld('ariadne', createBridge(ipcRenderer));
