import { readJsonFile, writeJsonFile } from '../json-file.ts';

/** What a `ChoiceFile` keeps and how it reads it back. */
export interface ChoiceFileOptions<T extends string> {
  file: string;
  /** The field of the JSON object that holds the choice. */
  key: string;
  is: (value: unknown) => value is T;
  /** The choice until the user makes one, or when the file can't be read. */
  fallback: T;
}

/**
 * One choice among a few (a picker in Settings › Browser), kept as JSON in
 * the app's data folder and read once. A missing or unreadable file, or a
 * value this build doesn't know, means the fallback.
 */
export class ChoiceFile<T extends string> {
  readonly #options: ChoiceFileOptions<T>;
  #value: T | undefined;

  constructor(options: ChoiceFileOptions<T>) {
    this.#options = options;
  }

  get(): T {
    if (this.#value) return this.#value;
    const { file, key, is, fallback } = this.#options;
    const data = readJsonFile(file);
    const value =
      typeof data === 'object' && data !== null
        ? (data as Record<string, unknown>)[key]
        : undefined;
    this.#value = is(value) ? value : fallback;
    return this.#value;
  }

  /** Takes effect at once; throws when it could not be saved for next time. */
  set(value: T): void {
    this.#value = value;
    writeJsonFile(this.#options.file, { [this.#options.key]: value });
  }
}
