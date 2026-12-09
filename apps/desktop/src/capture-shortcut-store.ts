import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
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
    let data: unknown;
    try {
      const text = readFileSync(this.#file, 'utf8');
      if (text.length > 1024) return undefined;
      data = JSON.parse(text);
    } catch {
      return undefined;
    }
    if (typeof data !== 'object' || data === null) return undefined;
    const { accelerator } = data as { accelerator?: unknown };
    if (accelerator === null) return null;
    return isCaptureShortcut(accelerator) ? accelerator : undefined;
  }

  set(accelerator: string | null): void {
    if (accelerator !== null && !isCaptureShortcut(accelerator)) {
      throw new Error('That is not a shortcut Ariadne can use.');
    }
    mkdirSync(dirname(this.#file), { recursive: true });
    // Write beside it and rename, so a crash never leaves half a file.
    const temporary = `${this.#file}.tmp`;
    writeFileSync(temporary, JSON.stringify({ accelerator }));
    renameSync(temporary, this.#file);
  }
}
