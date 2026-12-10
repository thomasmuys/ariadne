import { FILE_PART_BYTES, FileId } from '@ariadne/contracts';
import { join } from 'node:path';
import { z } from 'zod';
import { isRunnable, safeFileName } from '../browser-tabs/download-files.ts';
import type { StoredFiles } from './serve.ts';

/** What a window sends to open a file block's file. */
const FileRequest = z.object({ id: FileId, name: z.string().max(1000) });

/** What opening a stored file needs from the computer. */
export interface OpenFileDeps {
  files: StoredFiles;
  /** The folder opened files are written to, one subfolder per file. */
  folder: string;
  /** The size of the file at `path`, or undefined when there is none. */
  sizeOf: (path: string) => Promise<number | undefined>;
  /** Writes `parts` to `path` (creating its folder), replacing any file. */
  write: (path: string, parts: Uint8Array[]) => Promise<void>;
  /** Opens `path` with its default app; resolves to an error message or ''. */
  openPath: (path: string) => Promise<string>;
  /** Shows `path` selected in its folder, without opening it. */
  showItemInFolder: (path: string) => void;
}

/** Reads part of a file from `offset`: its bytes there, and its whole size. */
export type ReadPart = (
  offset: number,
) => Promise<{ size: number; data: Uint8Array }>;

/** Reads a whole file from the host, part by part. */
export async function readAll(read: ReadPart): Promise<Uint8Array[]> {
  const parts: Uint8Array[] = [];
  let offset = 0;
  let size = 1;
  while (offset < size) {
    const part = await read(offset);
    size = part.size;
    // Every pass must move on, whatever the host answers.
    if (part.data.length === 0) throw new Error('The file ended early');
    parts.push(part.data);
    offset += part.data.length;
  }
  return parts;
}

/**
 * Opens a copy written to `path` with the computer's own app, or only
 * shows it in its folder when it would run.
 */
export async function openCopy(
  path: string,
  name: string,
  deps: Pick<OpenFileDeps, 'openPath' | 'showItemInFolder'>,
): Promise<void> {
  if (isRunnable(path)) {
    deps.showItemInFolder(path);
    return;
  }
  const failure = await deps.openPath(path);
  if (failure) throw new Error(`Could not open ${name}: ${failure}`);
}

/**
 * Opens a file a page holds with the computer's own app: writes a copy
 * under the file's name to a folder of ours, then opens it, or only shows
 * it in its folder when it would run. A copy already there is reused, since
 * a stored file never changes.
 */
export async function openStoredFile(
  file: unknown,
  deps: OpenFileDeps,
): Promise<void> {
  const parsed = FileRequest.safeParse(file);
  if (!parsed.success) throw new Error('Not a stored file');
  const { id, name } = parsed.data;
  const path = join(deps.folder, id, safeFileName(name));
  const { size } = await deps.files.info(id);
  if ((await deps.sizeOf(path)) !== size) {
    await deps.write(
      path,
      await readAll((offset) => deps.files.read(id, offset, FILE_PART_BYTES)),
    );
  }
  await openCopy(path, name, deps);
}
