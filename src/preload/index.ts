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
  groupedCommandChannel,
  groupedCommandSchema,
  groupedWriteSchema,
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
  containerCommandChannel,
  containerListChannel,
  containerReadChannel,
  membershipCommandChannel,
  membershipListChannel,
  membershipReadChannel,
  workspaceChangedChannel,
  containerCommandSchema,
  containerWriteSchema,
  containerReadSchema,
  containerListSchema,
  membershipCommandSchema,
  membershipWriteSchema,
  membershipReadSchema,
  membershipListSchema,
  workspaceChangeSchema,
  uuidV4Schema,
} from '../contracts/index.ts';
import type { DesktopBridge } from '../contracts/index.ts';
import type { NoteChange, WorkspaceChange } from '../contracts/index.ts';

// Sandboxed preloads have limited Electron access. Never expose that object,
// events, arbitrary channels, paths, or an unvalidated main-process result.
if (
  process.isMainFrame &&
  location.href.split('#')[0] === 'ariadne://app/index.html'
) {
  const bridge: DesktopBridge = Object.freeze({
    async executeGroup(...args: unknown[]) {
      const admitted = args.length === 1 ? groupedCommandSchema.safeParse(args[0]) : null;
      if (!admitted?.success)
        return { status: 'rejected' as const, stepId: null, reason: 'Invalid grouped change set' };
      const result: unknown = await ipcRenderer.invoke(groupedCommandChannel, admitted.data);
      return groupedWriteSchema.parse(result);
    },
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
    async executeContainer(...args: unknown[]) {
      const admitted =
        args.length === 1 ? containerCommandSchema.safeParse(args[0]) : null;
      if (!admitted?.success)
        return {
          status: 'invalid' as const,
          reason: 'Invalid container command',
        };
      const result: unknown = await ipcRenderer.invoke(
        containerCommandChannel,
        admitted.data,
      );
      return containerWriteSchema.parse(result);
    },
    async listContainers(...args: unknown[]) {
      if (args.length !== 0) throw new Error('Invalid container list request');
      const result: unknown = await ipcRenderer.invoke(containerListChannel);
      return containerListSchema.parse(result);
    },
    async readContainer(...args: unknown[]) {
      const admitted =
        args.length === 1 ? uuidV4Schema.safeParse(args[0]) : null;
      if (!admitted?.success) return { status: 'missing' as const };
      const result: unknown = await ipcRenderer.invoke(
        containerReadChannel,
        admitted.data,
      );
      return containerReadSchema.parse(result);
    },
    async executeMembership(...args: unknown[]) {
      const admitted =
        args.length === 1 ? membershipCommandSchema.safeParse(args[0]) : null;
      if (!admitted?.success)
        return {
          status: 'invalid' as const,
          reason: 'Invalid membership command',
        };
      const result: unknown = await ipcRenderer.invoke(
        membershipCommandChannel,
        admitted.data,
      );
      return membershipWriteSchema.parse(result);
    },
    async listMembers(...args: unknown[]) {
      const admitted =
        args.length === 1 ? uuidV4Schema.safeParse(args[0]) : null;
      if (!admitted?.success) throw new Error('Invalid container ID');
      const result: unknown = await ipcRenderer.invoke(
        membershipListChannel,
        admitted.data,
      );
      return membershipListSchema.parse(result);
    },
    async readMembership(...args: unknown[]) {
      const container =
        args.length === 2 ? uuidV4Schema.safeParse(args[0]) : null;
      const member = args.length === 2 ? uuidV4Schema.safeParse(args[1]) : null;
      if (!container?.success || !member?.success)
        throw new Error('Invalid membership IDs');
      const result: unknown = await ipcRenderer.invoke(
        membershipReadChannel,
        container.data,
        member.data,
      );
      return membershipReadSchema.parse(result);
    },
    onWorkspaceChange(listener: (change: WorkspaceChange) => void) {
      if (typeof listener !== 'function')
        throw new Error('Invalid workspace listener');
      const receive = (_event: Electron.IpcRendererEvent, value: unknown) => {
        const admitted = workspaceChangeSchema.safeParse(value);
        if (admitted.success) listener(admitted.data);
      };
      ipcRenderer.on(workspaceChangedChannel, receive);
      return () => ipcRenderer.removeListener(workspaceChangedChannel, receive);
    },
  });
  contextBridge.exposeInMainWorld('ariadne', bridge);
}
