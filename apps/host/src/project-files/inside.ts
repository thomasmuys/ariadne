import { realpath, stat } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { isInside } from '../projects.ts';
import { RpcError } from '../rpc.ts';

/** How long one look at the disk may take: a share that is gone can hang. */
const DISK_TIMEOUT_MS = 3000;

/** A path the user may not browse, or one the disk would not answer for. */
export class FolderError extends RpcError {
  constructor(message: string) {
    super('bad_request', message);
  }
}

/** `work`, or a FolderError once it took longer than `DISK_TIMEOUT_MS`. */
export async function timed<T>(work: Promise<T>, path: string): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () =>
            reject(
              new FolderError(
                `${path} did not answer. Is the drive connected?`,
              ),
            ),
          DISK_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** Where a path inside a linked folder is, as asked and on disk. */
export interface Located {
  /** The path as asked, normalized: what the user sees and chips keep. */
  path: string;
  /** Where it really is, with links followed. */
  real: string;
  /** The linked folder that holds it, as the project keeps it. */
  folder: string;
  /** The linked folder that holds it, with links followed. */
  realFolder: string;
}

/**
 * Finds `path` inside one of `folders`, following links on both sides, so
 * a link inside a folder can never lead out of it. Throws a FolderError
 * for anything outside them or not there.
 */
export async function locateInside(
  path: string,
  folders: readonly string[],
): Promise<Located> {
  if (!isAbsolute(path)) throw new FolderError('A path needs to be absolute.');
  const asked = resolve(path);
  // `name:stream` names a hidden stream of a file on Windows, never a file.
  if (process.platform === 'win32' && asked.slice(2).includes(':'))
    throw new FolderError(`${asked} is not a file or folder name.`);
  for (const folder of folders) {
    if (!isInside(asked, folder)) continue;
    const real = await timed(realpath(asked), asked).catch(notThere(asked));
    const realFolder = await timed(realpath(folder), folder).catch(
      notThere(folder),
    );
    if (isInside(real, realFolder))
      return { path: asked, real, folder, realFolder };
  }
  throw new FolderError(`${asked} is not in this project's folders.`);
}

/**
 * Like `locateInside`, for a file rather than a folder, and whether it may
 * run as a program: a file with an execute bit runs when opened on macOS
 * and Linux, whatever its name.
 */
export async function locateFile(
  path: string,
  folders: readonly string[],
  /** Folders are found too, as programs (see below). */
  options: { folders?: boolean } = {},
): Promise<Located & { executable: boolean }> {
  const found = await locateInside(path, folders);
  const info = await timed(stat(found.real), found.path).catch(
    notThere(found.path),
  );
  // A folder is only ever shown in its parent, never opened: a macOS app
  // is a folder, and opening it runs it. So it counts as a program.
  if (info.isDirectory() && options.folders)
    return { ...found, executable: true };
  if (!info.isFile()) throw new FolderError(`${found.path} is not a file.`);
  const executable = process.platform !== 'win32' && (info.mode & 0o111) !== 0;
  return { ...found, executable };
}

function notThere(path: string): (error: unknown) => never {
  return (error) => {
    if (error instanceof FolderError) throw error;
    throw new FolderError(`${path} is not on this computer right now.`);
  };
}
