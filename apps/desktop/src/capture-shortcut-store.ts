import { readJsonFile, writeJsonFile } from './json-file.ts';
import { isCaptureShortcut, type ShortcutStore } from './capture-shortcut.ts';

/**
 * The user's chosen hotkey, kept as JSON in the app's data folder. A missing
 * or unreadable file means "not chosen", so the default applies.
 */
export class CaptureShortcutStore implements ShortcutStore {
  readonly #file: string;

  constructor(file: string) {
    this.#file = file;
  }

  /** The chosen shortcut, null when turned off, undefined when not chosen. */
  get(): string | null | undefined {
    const data = readJsonFile(this.#file);
    if (typeof data !== 'object' || data === null) return undefined;
    const { accelerator } = data as { accelerator?: unknown };
    if (accelerator === null) return null;
    return isCaptureShortcut(accelerator) ? accelerator : undefined;
  }

  set(accelerator: string | null): void {
    if (accelerator !== null && !isCaptureShortcut(accelerator)) {
      throw new Error('That is not a shortcut Ariadne can use.');
    }
    writeJsonFile(this.#file, { accelerator });
  }
}
