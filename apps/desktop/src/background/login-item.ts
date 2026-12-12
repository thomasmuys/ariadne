import { BACKGROUND_ARG } from './start-mode.ts';

/**
 * The value name of Ariadne's entry under the user's Run key (and Startup
 * apps' StartupApproved\Run), the app's AppUserModelId. The uninstaller
 * removes both (`installer/installer.nsh`).
 */
export const LOGIN_ITEM_NAME = 'dev.ariadne.desktop';

/** An entry in the user's Run key that starts a program. */
export interface LoginEntry {
  name: string;
  path: string;
  args: readonly string[];
  /** Off when Windows' Startup apps (or Task Manager) turned it off. */
  enabled: boolean;
}

/** What the login item needs of the system: Electron's calls on Windows. */
export interface LoginSystem {
  /** The current user's Run entries that start `path`. */
  entries(path: string): LoginEntry[];
  /** Writes Ariadne's entry, on or off in Startup apps as `enabled` says. */
  write(entry: { path: string; args: string[]; enabled: boolean }): void;
  /** Removes Ariadne's entry and its Startup apps state. */
  remove(): void;
}

/** Start Ariadne when I sign in to Windows, as the Run key has it. */
export interface LoginState {
  /** Ariadne has a Run entry. */
  on: boolean;
  /** It has one, but Startup apps turned it off: it won't start. */
  turnedOffInWindows: boolean;
}

/** The arguments the login item passes. */
function loginArgs(startInTray: boolean): string[] {
  return startInTray ? [BACKGROUND_ARG] : [];
}

/**
 * Ariadne's login item: on Windows an entry in the user's Run key that
 * Windows starts at sign-in, which Startup apps can turn off. The Run key is
 * the truth: the setting shows what it holds. `program` is the running
 * copy; `known` the program the entry was last written for, so an entry
 * from a copy installed elsewhere is still found and rewritten.
 */
export class LoginItem {
  readonly #system: LoginSystem;
  readonly #program: string;
  readonly #known: () => string | undefined;
  readonly #remember: (program: string) => void;

  constructor(options: {
    system: LoginSystem;
    program: string;
    known: () => string | undefined;
    remember: (program: string) => void;
  }) {
    this.#system = options.system;
    this.#program = options.program;
    this.#known = options.known;
    this.#remember = options.remember;
  }

  state(): LoginState {
    const entry = this.#entry();
    return {
      on: entry !== undefined,
      turnedOffInWindows: entry !== undefined && !entry.enabled,
    };
  }

  /**
   * Points an entry at this copy with today's arguments when it starts
   * another one or differently. Keeps it off when Startup apps turned it
   * off: Ariadne never turns it back on by itself.
   */
  repair(startInTray: boolean): void {
    const entry = this.#entry();
    if (!entry) return;
    const args = loginArgs(startInTray);
    if (
      samePath(entry.path, this.#program) &&
      entry.args.length === args.length &&
      entry.args.every((arg, index) => arg === args[index])
    )
      return;
    this.#write(args, entry.enabled);
  }

  /** The user's switch: on writes an entry that starts, off removes it. */
  set(on: boolean, startInTray: boolean): void {
    if (!on) {
      this.#system.remove();
      return;
    }
    // Already there: keep what Startup apps says about it.
    const entry = this.#entry();
    this.#write(loginArgs(startInTray), entry?.enabled ?? true);
  }

  #write(args: string[], enabled: boolean): void {
    this.#system.write({ path: this.#program, args, enabled });
    this.#remember(this.#program);
  }

  /** Ariadne's entry, found by this copy's path or the one last written. */
  #entry(): LoginEntry | undefined {
    const known = this.#known();
    const paths =
      known && !samePath(known, this.#program)
        ? [this.#program, known]
        : [this.#program];
    for (const path of paths) {
      const entry = this.#system
        .entries(path)
        .find((item) => item.name === LOGIN_ITEM_NAME);
      if (entry) return entry;
    }
    return undefined;
  }
}

/** Windows paths compare without case. */
function samePath(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}
