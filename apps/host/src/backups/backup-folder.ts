import { stat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { RpcError } from '../rpc.ts';

/* The backup folder's checks and its problems in words a user can act on. */

/** Refuses a backup folder that is not a full path to a folder that is there. */
export async function checkFolder(folder: string): Promise<void> {
  if (!isAbsolute(folder)) {
    throw new RpcError('bad_request', 'Choose a full folder path.');
  }
  const info = await stat(folder).catch(() => undefined);
  if (!info?.isDirectory()) {
    throw new RpcError('bad_request', 'That folder does not exist.');
  }
}

/** Why the backup folder could not be read. */
export function readProblem(error: unknown): string {
  return `Could not read the backup folder: ${folderProblem(error)}`;
}

/** What went wrong with a folder or file, in words a user can act on. */
export function folderProblem(error: unknown): string {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  switch (code) {
    case 'ENOENT':
      return 'the backup folder is missing or offline.';
    case 'EACCES':
    case 'EPERM':
      return 'Ariadne may not write to the backup folder.';
    case 'ENOSPC':
      return 'the backup folder is full.';
    default:
      return error instanceof Error ? error.message : String(error);
  }
}
