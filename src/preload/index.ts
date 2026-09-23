import { contextBridge, ipcRenderer } from 'electron';
import {
  isShellInfo,
  shellInfoChannel,
  isAppearancePreferences,
  appearanceReadChannel,
  appearanceWriteChannel,
  noteCommandChannel,
  noteReadChannel,
  noteListChannel,
  noteNotificationsChannel,
  noteChangedChannel,
  isNoteRead,
  isNoteWrite,
  isNoteChange,
  isNoteListEntry,
} from '../contracts/index.ts';
import type { DesktopBridge } from '../contracts/index.ts';
import type { NoteChange } from '../contracts/index.ts';

// Sandboxed preloads have limited Electron access. Never expose that object,
// events, arbitrary channels, paths, or an unvalidated main-process result.
if (
  process.isMainFrame &&
  location.href.split('#')[0] === 'ariadne://app/index.html'
) {
  const bridge: DesktopBridge = Object.freeze({
    async getShellInfo(...args: unknown[]) {
      if (args.length !== 0) throw new Error('Invalid shell-info request');
      const result: unknown = await ipcRenderer.invoke(shellInfoChannel);
      if (!isShellInfo(result)) throw new Error('Invalid shell-info response');
      return result;
    },
    async getAppearance(...args: unknown[]) {
      if (args.length !== 0) throw new Error('Invalid appearance request');
      const result: unknown = await ipcRenderer.invoke(appearanceReadChannel);
      if (!isAppearancePreferences(result))
        throw new Error('Invalid appearance response');
      return result;
    },
    async setAppearance(...args: unknown[]) {
      if (args.length !== 1 || !isAppearancePreferences(args[0]))
        throw new Error('Invalid appearance request');
      await ipcRenderer.invoke(appearanceWriteChannel, args[0]);
    },
    async executeNote(...args: unknown[]) {
      if (args.length !== 1 || typeof args[0] !== 'object' || args[0] === null)
        throw new Error('Invalid note command');
      const result: unknown = await ipcRenderer.invoke(
        noteCommandChannel,
        args[0],
      );
      if (!isNoteWrite(result)) throw new Error('Invalid note response');
      return result;
    },
    async readNote(...args: unknown[]) {
      if (args.length !== 1 || typeof args[0] !== 'string')
        throw new Error('Invalid note read');
      const result: unknown = await ipcRenderer.invoke(
        noteReadChannel,
        args[0],
      );
      if (!isNoteRead(result)) throw new Error('Invalid note response');
      return result;
    },
    async listNotes(...args: unknown[]) {
      if (args.length !== 0) throw new Error('Invalid note list');
      const result: unknown = await ipcRenderer.invoke(noteListChannel);
      if (!Array.isArray(result) || !result.every(isNoteListEntry))
        throw new Error('Invalid note list response');
      return result;
    },
    async noteChanges(...args: unknown[]) {
      if (
        args.length !== 1 ||
        !Number.isSafeInteger(args[0]) ||
        (args[0] as number) < 0
      )
        throw new Error('Invalid notification sequence');
      const result: unknown = await ipcRenderer.invoke(
        noteNotificationsChannel,
        args[0],
      );
      if (!Array.isArray(result) || !result.every(isNoteChange))
        throw new Error('Invalid note notifications response');
      return result;
    },
    onNoteChange(listener: (change: NoteChange) => void) {
      if (typeof listener !== 'function')
        throw new Error('Invalid note listener');
      const receive = (_event: Electron.IpcRendererEvent, value: unknown) => {
        if (isNoteChange(value)) listener(value);
      };
      ipcRenderer.on(noteChangedChannel, receive);
      return () => {
        ipcRenderer.removeListener(noteChangedChannel, receive);
      };
    },
  });
  contextBridge.exposeInMainWorld('ariadne', bridge);
}
