import { readJsonFile, writeJsonFile } from '../json-file.ts';

/** What the user chose about running in the background, and what they were told. */
export interface BackgroundSettings {
  /** Closing the last window keeps Ariadne running in the tray (the default). */
  closeToTray: boolean;
  /** The first close to the tray has said so in a notification. */
  toldAboutTray: boolean;
}

const DEFAULTS: BackgroundSettings = {
  closeToTray: true,
  toldAboutTray: false,
};

/**
 * The background settings, kept as JSON in the app's data folder and read
 * before the first window. A missing or unreadable file, or a field of the
 * wrong type, means the default for that field.
 */
export class BackgroundStore {
  readonly #file: string;

  constructor(file: string) {
    this.#file = file;
  }

  get(): BackgroundSettings {
    const data = readJsonFile(this.#file);
    if (typeof data !== 'object' || data === null) return { ...DEFAULTS };
    const { closeToTray, toldAboutTray } = data as Record<string, unknown>;
    return {
      closeToTray:
        typeof closeToTray === 'boolean' ? closeToTray : DEFAULTS.closeToTray,
      toldAboutTray:
        typeof toldAboutTray === 'boolean'
          ? toldAboutTray
          : DEFAULTS.toldAboutTray,
    };
  }

  /** Changes the fields in `change`, keeping the rest. */
  set(change: Partial<BackgroundSettings>): BackgroundSettings {
    const next = { ...this.get(), ...change };
    writeJsonFile(this.#file, next);
    return next;
  }
}
