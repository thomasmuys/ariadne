import { contextBridge, ipcRenderer } from 'electron';
import {
  isShellInfo,
  shellInfoChannel,
  isAppearancePreferences,
  appearancePreferencesSchema,
  appearanceWriteResultSchema,
  invalidAppearance,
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
  noteCommandInputSchema,
  noteReadInputSchema,
  noteChangesInputSchema,
  validationIssues,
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
      const invalid = invalidAppearance(
        args.length === 1 ? args[0] : undefined,
      );
      if (invalid) return invalid;
      const admitted = appearancePreferencesSchema.parse(args[0]);
      const result: unknown = await ipcRenderer.invoke(
        appearanceWriteChannel,
        admitted,
      );
      const response = appearanceWriteResultSchema.safeParse(result);
      if (!response.success) throw new Error('Invalid appearance response');
      if (response.data) return response.data;
    },
    async executeNote(...args: unknown[]) {
      const admitted =
        args.length === 1 ? noteCommandInputSchema.safeParse(args[0]) : null;
      if (!admitted || !admitted.success)
        return {
          status: 'invalid' as const,
          reason: 'Invalid note command',
          ...(admitted
            ? { fieldErrors: validationIssues(admitted.error) }
            : {}),
        };
      const result: unknown = await ipcRenderer.invoke(
        noteCommandChannel,
        admitted.data,
      );
      if (!isNoteWrite(result)) throw new Error('Invalid note response');
      return result;
    },
    async readNote(...args: unknown[]) {
      const admitted =
        args.length === 1 ? noteReadInputSchema.safeParse(args[0]) : null;
      if (!admitted || !admitted.success)
        return {
          status: 'invalid' as const,
          reason: 'Invalid note ID',
          ...(admitted
            ? {
                fieldErrors: validationIssues(admitted.error).map((issue) => ({
                  ...issue,
                  path: 'itemId',
                })),
              }
            : {}),
        };
      const result: unknown = await ipcRenderer.invoke(
        noteReadChannel,
        admitted.data,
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
        !noteChangesInputSchema.safeParse(args[0]).success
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
