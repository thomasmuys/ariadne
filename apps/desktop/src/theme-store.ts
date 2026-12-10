import { readJsonFile, writeJsonFile } from './json-file.ts';
import { isThemeSource, type ThemeSource } from './theme.ts';

/**
 * The chosen theme, kept as JSON in the app's data folder. A missing or
 * unreadable file means Follow system.
 */
export class ThemeStore {
  readonly #file: string;

  constructor(file: string) {
    this.#file = file;
  }

  get(): ThemeSource {
    const data = readJsonFile(this.#file);
    if (typeof data !== 'object' || data === null) return 'system';
    const { theme } = data as { theme?: unknown };
    return isThemeSource(theme) ? theme : 'system';
  }

  set(theme: ThemeSource): void {
    if (!isThemeSource(theme)) throw new Error('Not a theme');
    writeJsonFile(this.#file, { theme });
  }
}
