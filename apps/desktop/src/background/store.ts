import { readJsonFile, writeJsonFile } from '../json-file.ts';

/** What the user chose about running in the background, and what they were told. */
export interface BackgroundSettings {
  /** Closing the last window keeps Ariadne running in the tray (the default). */
  closeToTray: boolean;
  /** The first close to the tray has said so in a notification. */
  toldAboutTray: boolean;
  /** Started at sign-in, Ariadne waits in the tray without a window. */
  startInTray: boolean;
  /**
   * The program the login item was last written for, so a copy installed
   * elsewhere finds and rewrites it (`login-item.ts`).
   */
  loginPath?: string;
}

const DEFAULTS: BackgroundSettings = {
  closeToTray: true,
  toldAboutTray: false,
  startInTray: true,
};

/** Longer than any Windows path: not one we wrote. */
const MAX_PATH_CHARS = 600;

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
    const { closeToTray, toldAboutTray, startInTray, loginPath } =
      data as Record<string, unknown>;
    const flag = (value: unknown, fallback: boolean) =>
      typeof value === 'boolean' ? value : fallback;
    return {
      closeToTray: flag(closeToTray, DEFAULTS.closeToTray),
      toldAboutTray: flag(toldAboutTray, DEFAULTS.toldAboutTray),
      startInTray: flag(startInTray, DEFAULTS.startInTray),
      ...(typeof loginPath === 'string' &&
      loginPath.length > 0 &&
      loginPath.length <= MAX_PATH_CHARS
        ? { loginPath }
        : {}),
    };
  }

  /** Changes the fields in `change`, keeping the rest. */
  set(change: Partial<BackgroundSettings>): BackgroundSettings {
    const next = { ...this.get(), ...change };
    writeJsonFile(this.#file, next);
    return next;
  }
}
