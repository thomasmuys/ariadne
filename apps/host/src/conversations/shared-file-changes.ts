import { FolderPath, type ConversationRef } from '@ariadne/contracts';
import { basename } from 'node:path';
import { z } from 'zod';
import { RpcError } from '../rpc.ts';
import { SHARED_CHANGE, SharedChange } from '../shared-files/mcp.ts';
import type { SharedFiles } from '../shared-files/shared-files.ts';
import type { NewChange } from './changes.ts';

/** What takes back a change the chat made in a project's shared folder. */
export const SHARED_FILE_UNDO = [
  /** A file it wrote; undo deletes it while it holds what was written. */
  z.object({
    kind: z.literal('shared-file-added'),
    projectId: z.string(),
    hash: z.string(),
  }),
  /** A folder it made; undo removes it while it is empty. */
  z.object({ kind: z.literal('shared-folder-made'), projectId: z.string() }),
  /** A file or folder it renamed; undo gives back the name it had. */
  z.object({
    kind: z.literal('shared-file-renamed'),
    projectId: z.string(),
    from: FolderPath,
  }),
] as const;
export type SharedFileUndo = z.infer<(typeof SHARED_FILE_UNDO)[number]>;

const KINDS = new Set<string>(
  SHARED_FILE_UNDO.map((undo) => undo.shape.kind.value),
);

/** Whether `undo` takes back a change to a shared folder. */
export const isSharedFileUndo = <U extends { kind: string }>(
  undo: U | SharedFileUndo,
): undo is SharedFileUndo => KINDS.has(undo.kind);

/** What undoes the chat's changes to shared folders. */
export type SharedFileUndoer = Pick<
  SharedFiles,
  'removeAdded' | 'removeEmptyFolder' | 'rename'
>;

/** The file or folder a change is about, named as the chat's row shows it. */
const fileRef = (path: string): ConversationRef => ({
  kind: 'file',
  id: path,
  title: basename(path),
});

/** The change a shared file tool's answer says it made. */
function changeOf(answer: unknown): SharedChange | undefined {
  if (typeof answer !== 'object' || answer === null) return undefined;
  const meta = (answer as { _meta?: unknown })._meta;
  if (typeof meta !== 'object' || meta === null) return undefined;
  const found = SharedChange.safeParse(
    (meta as Record<string, unknown>)[SHARED_CHANGE],
  );
  return found.success ? found.data : undefined;
}

/** A shared file change as the chat records it, with what takes it back. */
function recorded(change: SharedChange): NewChange {
  switch (change.kind) {
    case 'added':
      return {
        ref: fileRef(change.path),
        summary: 'Added to shared files',
        undo: {
          kind: 'shared-file-added',
          projectId: change.projectId,
          hash: change.hash,
        },
      };
    case 'folder':
      return {
        ref: fileRef(change.path),
        summary: 'Made a folder in shared files',
        undo: { kind: 'shared-folder-made', projectId: change.projectId },
      };
    case 'renamed':
      return {
        ref: fileRef(change.to),
        summary: `Renamed “${basename(change.from)}” to`,
        undo: {
          kind: 'shared-file-renamed',
          projectId: change.projectId,
          from: change.from,
        },
      };
  }
}

/**
 * The shared file tools write on disk, so they answer later: each says in
 * its answer what it changed (see `registerSharedFileTools`).
 */
const watchShared =
  () =>
  (worked: boolean, answer: unknown): NewChange | undefined => {
    const change = worked ? changeOf(answer) : undefined;
    return change && recorded(change);
  };

/** The chat's shared file tools whose changes are recorded. */
export const SHARED_FILE_WATCHERS: Record<
  string,
  | (() => (worked: boolean, answer: unknown) => NewChange | undefined)
  | undefined
> = {
  add_shared_file: watchShared,
  new_shared_folder: watchShared,
  rename_shared_file: watchShared,
};

/**
 * Takes back a change to a shared folder: a file the chat wrote goes while
 * it holds what was written, a folder it made while it is empty, and a name
 * it gave goes back while the file still has it.
 */
export async function undoSharedFile(
  files: SharedFileUndoer | undefined,
  path: string,
  undo: SharedFileUndo,
): Promise<void> {
  if (!files)
    throw new RpcError('bad_request', 'shared files are not available');
  switch (undo.kind) {
    case 'shared-file-added':
      return files.removeAdded(undo.projectId, path, undo.hash);
    case 'shared-folder-made':
      return files.removeEmptyFolder(undo.projectId, path);
    case 'shared-file-renamed':
      await files.rename(undo.projectId, path, basename(undo.from));
      return;
  }
}
