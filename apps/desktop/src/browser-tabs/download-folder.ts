import { open, rm } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { readJsonFile, writeJsonFile } from '../json-file.ts';
import type { DownloadFolder } from './download-service.ts';

/** Longest folder path kept; Windows' long paths stop at 32,767. */
const MAX_FOLDER_PATH = 4096;
/** The settings file holds one path, escaped, and its key. */
const MAX_FILE_CHARS = 2 * MAX_FOLDER_PATH + 64;

const isFolderPath = (value: unknown): value is string =>
  typeof value === 'string' &&
  value.length > 0 &&
  value.length <= MAX_FOLDER_PATH &&
  isAbsolute(value);

/**
 * The folder browser downloads go to, kept as JSON in the app's data
 * folder. Missing, unreadable or not a full path means the system's
 * Downloads folder, `fallback`.
 */
export class DownloadFolderStore {
  readonly #file: string;
  readonly #fallback: () => string;
  #chosen: string | undefined;

  constructor(file: string, fallback: () => string) {
    this.#file = file;
    this.#fallback = fallback;
    const data = readJsonFile(file, MAX_FILE_CHARS);
    const folder =
      typeof data === 'object' && data !== null
        ? (data as { folder?: unknown }).folder
        : undefined;
    this.#chosen = isFolderPath(folder) ? folder : undefined;
  }

  get(): DownloadFolder {
    return this.#chosen
      ? { folder: this.#chosen, defaultFolder: false }
      : { folder: this.#fallback(), defaultFolder: true };
  }

  /** Keeps `folder` for new downloads; undefined goes back to the default. */
  set(folder: string | undefined): void {
    if (folder !== undefined && !isFolderPath(folder)) {
      throw new Error('Choose a folder on this computer.');
    }
    writeJsonFile(this.#file, { folder: folder ?? null });
    this.#chosen = folder;
  }
}

/**
 * Writes `data` to a new file at `path`, failing if one is there already.
 * A write that fails part way (a full disk) removes what it wrote.
 */
export async function writeNewFile(
  path: string,
  data: Uint8Array,
): Promise<void> {
  const file = await open(path, 'wx');
  try {
    await file.writeFile(data);
    await file.close();
  } catch (error) {
    await file.close().catch(() => undefined);
    await rm(path, { force: true });
    throw error;
  }
}
