import { readJsonFile, writeJsonFile } from '../json-file.ts';

/**
 * Whether the user wants desktop notifications about agent runs, kept as
 * JSON in the app's data folder. On unless they turned it off.
 */
export class RunNoticeStore {
  readonly #file: string;

  constructor(file: string) {
    this.#file = file;
  }

  get(): boolean {
    const data = readJsonFile(this.#file);
    if (typeof data !== 'object' || data === null) return true;
    const { enabled } = data as { enabled?: unknown };
    return enabled !== false;
  }

  set(enabled: boolean): void {
    writeJsonFile(this.#file, { enabled });
  }
}
