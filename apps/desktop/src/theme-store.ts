import { type Appearance, isAppearance, readAppearance } from './appearance.ts';
import { readJsonFile, writeJsonFile } from './json-file.ts';
import { isThemeSource, type ThemeSource } from './theme.ts';

/**
 * The chosen theme, accent, contrast and page font, kept as JSON in the app's data
 * folder. A missing or unreadable value means its default: Follow system,
 * Monochrome, Standard, Sans.
 */
export class ThemeStore {
  readonly #file: string;

  constructor(file: string) {
    this.#file = file;
  }

  get(): ThemeSource {
    const { theme } = this.#read();
    return isThemeSource(theme) ? theme : 'system';
  }

  set(theme: ThemeSource): void {
    if (!isThemeSource(theme)) throw new Error('Not a theme');
    this.#write({ theme });
  }

  appearance(): Appearance {
    return readAppearance(this.#read());
  }

  setAppearance(appearance: Appearance): void {
    if (!isAppearance(appearance)) throw new Error('Not an appearance');
    const { accent, contrast, pageFont, pageFamily } = appearance;
    this.#write({
      accent,
      contrast,
      pageFont,
      pageFamily,
      textSize: appearance.textSize,
    });
  }

  #read(): Record<string, unknown> {
    const data = readJsonFile(this.#file);
    return typeof data === 'object' && data !== null && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : {};
  }

  /** Changes only the given fields; the rest, unknown ones too, stay. */
  #write(fields: Record<string, unknown>): void {
    writeJsonFile(this.#file, { ...this.#read(), ...fields });
  }
}
