import { z } from 'zod';

/** What moving a Delete's files to the trash needs from the host and the computer. */
export interface TrashSharedDeps {
  /** The paths a Delete hid, once; none for a token undone or taken. */
  take: (token: string) => Promise<string[]>;
  /** Moves one file or folder to the system trash. */
  trashItem: (path: string) => Promise<void>;
  /** Shows the files the trash refused again. */
  failed: (paths: string[]) => Promise<void>;
}

const Token = z.uuid();

/**
 * Moves the files of a Delete from a project's shared folder to the system
 * trash. Only paths the host hid for that token are moved, so a window
 * can't send any other file to the trash. Files the trash refuses (a
 * network drive without one) are shown again, and the error names them.
 */
export async function trashSharedFiles(
  token: unknown,
  deps: TrashSharedDeps,
): Promise<void> {
  const parsed = Token.safeParse(token);
  if (!parsed.success) throw new Error('Not a delete of shared files');
  const paths = await deps.take(parsed.data);
  const refused: string[] = [];
  for (const path of paths) {
    try {
      await deps.trashItem(path);
    } catch {
      refused.push(path);
    }
  }
  if (refused.length === 0) return;
  await deps.failed(refused);
  const names = refused.map((path) => path.split(/[\\/]/).pop()).join(', ');
  throw new Error(
    `The system trash refused ${names}, so ${refused.length === 1 ? 'it stays' : 'they stay'} in the shared folder.`,
  );
}
