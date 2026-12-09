/**
 * The global hotkey that opens quick capture: which one, and whether Ariadne
 * holds it. `taken` means another app already holds it; `off` that the user
 * turned the hotkey off.
 */
export interface CaptureShortcutState {
  /** Electron accelerator, such as `Alt+Shift+Space`; null when off. */
  accelerator: string | null;
  /** The accelerator in words for this platform, such as `Alt+Shift+Space`. */
  label: string;
  status: 'on' | 'taken' | 'off';
}

/** What setting a new shortcut did. */
export type SetCaptureShortcutResult =
  | { ok: true; state: CaptureShortcutState }
  | { ok: false; reason: 'taken' | 'invalid'; state: CaptureShortcutState };

/** `process.platform`, or a guess from the user agent in a window. */
type Platform = string;

/**
 * The hotkey used until the user picks one. Ctrl+Shift+Space (Cmd+Shift+Space
 * on a Mac) is 1Password's Quick Access by default, so it clashed for many
 * people. Neither the systems nor common launchers and password managers use
 * these.
 */
export function defaultCaptureShortcut(platform: Platform): string {
  return platform === 'darwin' ? 'Control+Shift+Space' : 'Alt+Shift+Space';
}

/**
 * The app that usually holds `accelerator` by default, for the note that says
 * it is taken. Windows cannot tell which app holds a hotkey, so this guesses.
 */
export function likelyOwner(
  accelerator: string,
  platform: Platform,
): string | undefined {
  const quickAccess =
    platform === 'darwin' ? 'Command+Shift+Space' : 'Control+Shift+Space';
  return accelerator === quickAccess ? "1Password's Quick Access" : undefined;
}

const MODIFIERS = ['Control', 'Alt', 'Shift', 'Command', 'Super'] as const;
type Modifier = (typeof MODIFIERS)[number];

/** Keys a shortcut may end with: letters, digits, Space and F1 to F12. */
const KEY = /^(?:[A-Z]|[0-9]|Space|F(?:[1-9]|1[0-2]))$/;
const MAX_LENGTH = 64;

/**
 * Whether `value` is a shortcut this app accepts: one or more distinct
 * modifiers that include Control, Alt, Command or Super (Shift alone would
 * take a capital letter from every app), then one key.
 */
export function isCaptureShortcut(value: unknown): value is string {
  if (typeof value !== 'string' || value.length > MAX_LENGTH) return false;
  const parts = value.split('+');
  const key = parts.pop();
  if (!key || !KEY.test(key) || parts.length === 0) return false;
  const seen = new Set<string>();
  for (const part of parts) {
    if (!(MODIFIERS as readonly string[]).includes(part) || seen.has(part)) {
      return false;
    }
    seen.add(part);
  }
  return parts.some((part) => part !== 'Shift');
}

const MODIFIER_LABELS: Record<'mac' | 'other', Record<Modifier, string>> = {
  mac: {
    Control: 'Ctrl',
    Alt: 'Option',
    Shift: 'Shift',
    Command: 'Cmd',
    Super: 'Cmd',
  },
  other: {
    Control: 'Ctrl',
    Alt: 'Alt',
    Shift: 'Shift',
    Command: 'Win',
    Super: 'Win',
  },
};

/** A shortcut in words for `platform`, such as `Ctrl+Alt+N`. */
export function shortcutLabel(accelerator: string, platform: Platform): string {
  const names = MODIFIER_LABELS[platform === 'darwin' ? 'mac' : 'other'];
  return accelerator
    .split('+')
    .map((part) => (part in names ? names[part as Modifier] : part))
    .join('+');
}

/**
 * Whether `accelerator` would take typed characters from every app: outside
 * macOS, AltGr reaches apps as Ctrl+Alt, so Ctrl+Alt with a letter or digit
 * is how many layouts type €, @ or ł.
 */
export function takesAltGr(accelerator: string, platform: Platform): boolean {
  if (platform === 'darwin') return false;
  const parts = accelerator.split('+');
  const key = parts.pop() ?? '';
  return (
    parts.length === 2 &&
    parts.includes('Control') &&
    parts.includes('Alt') &&
    /^[A-Z0-9]$/.test(key)
  );
}

/** The parts of a key press a shortcut is made from. */
export interface KeyPress {
  key: string;
  code: string;
  ctrlKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
  metaKey: boolean;
}

/**
 * The shortcut a key press makes, or undefined while only modifiers are held
 * or the key cannot start quick capture. Letters follow the keyboard layout
 * (the key marked A is A); digits use the key's position, since several
 * layouts need Shift for them.
 */
export function shortcutFromKeys(
  press: KeyPress,
  platform: Platform,
): string | undefined {
  let key: string | undefined;
  if (/^[a-z]$/i.test(press.key)) key = press.key.toUpperCase();
  else if (/^Key[A-Z]$/.test(press.code)) key = press.code.slice(3);
  else if (/^Digit[0-9]$/.test(press.code)) key = press.code.slice(5);
  else if (press.code === 'Space') key = 'Space';
  else if (/^F(?:[1-9]|1[0-2])$/.test(press.code)) key = press.code;
  if (!key) return undefined;
  const parts: string[] = [];
  if (press.ctrlKey) parts.push('Control');
  if (press.altKey) parts.push('Alt');
  if (press.shiftKey) parts.push('Shift');
  if (press.metaKey) parts.push(platform === 'darwin' ? 'Command' : 'Super');
  const accelerator = [...parts, key].join('+');
  return isCaptureShortcut(accelerator) && !takesAltGr(accelerator, platform)
    ? accelerator
    : undefined;
}

/** Where the chosen hotkey is kept (`CaptureShortcutStore` in main). */
export interface ShortcutStore {
  /** The chosen shortcut, null when turned off, undefined when not chosen. */
  get(): string | null | undefined;
  set(accelerator: string | null): void;
}

/** Registers and unregisters a global hotkey (Electron's `globalShortcut`). */
export interface HotkeyRegistry {
  /** False when another app holds it. May throw on an accelerator it rejects. */
  register(accelerator: string, run: () => void): boolean;
  unregister(accelerator: string): void;
}

/**
 * Keeps the quick capture hotkey: registers the chosen one (or the default),
 * switches to a new one only once it is registered, and reports when another
 * app holds it instead of interrupting the user.
 */
export class CaptureShortcut {
  readonly #store: ShortcutStore;
  readonly #registry: HotkeyRegistry;
  readonly #platform: Platform;
  readonly #run: () => void;
  #accelerator: string | null = null;
  #held = false;

  constructor(options: {
    store: ShortcutStore;
    registry: HotkeyRegistry;
    platform: Platform;
    run: () => void;
  }) {
    this.#store = options.store;
    this.#registry = options.registry;
    this.#platform = options.platform;
    this.#run = options.run;
  }

  /**
   * Registers the stored shortcut, or the default when none is stored.
   * Only Windows and X11 report a hotkey another app holds; on macOS and
   * Wayland registering may succeed and the hotkey never fire, which is why
   * the sidebar also has a button.
   */
  start(): CaptureShortcutState {
    const stored = this.#store.get();
    this.#accelerator =
      stored === undefined ? defaultCaptureShortcut(this.#platform) : stored;
    this.#held =
      this.#accelerator !== null && this.#tryRegister(this.#accelerator);
    return this.state();
  }

  state(): CaptureShortcutState {
    const accelerator = this.#accelerator;
    return {
      accelerator,
      label: accelerator ? shortcutLabel(accelerator, this.#platform) : '',
      status: accelerator === null ? 'off' : this.#held ? 'on' : 'taken',
    };
  }

  /**
   * Switches to `accelerator`, or turns the hotkey off with null. Keeps the
   * current one when the new one is taken or invalid. Choosing the shortcut
   * already in use tries to register it again, for when the other app quit.
   */
  set(accelerator: string | null): SetCaptureShortcutResult {
    if (
      accelerator !== null &&
      (!isCaptureShortcut(accelerator) ||
        takesAltGr(accelerator, this.#platform))
    ) {
      return { ok: false, reason: 'invalid', state: this.state() };
    }
    if (accelerator !== null && accelerator === this.#accelerator) {
      if (!this.#held) this.#held = this.#tryRegister(accelerator);
      if (!this.#held) {
        return { ok: false, reason: 'taken', state: this.state() };
      }
      this.#store.set(accelerator);
      return { ok: true, state: this.state() };
    }
    if (accelerator !== null && !this.#tryRegister(accelerator)) {
      return { ok: false, reason: 'taken', state: this.state() };
    }
    try {
      this.#store.set(accelerator);
    } catch (error) {
      // Not saved: keep the old hotkey, as the next start would.
      if (accelerator !== null) this.#registry.unregister(accelerator);
      throw error;
    }
    if (this.#held && this.#accelerator) {
      this.#registry.unregister(this.#accelerator);
    }
    this.#accelerator = accelerator;
    this.#held = accelerator !== null;
    return { ok: true, state: this.state() };
  }

  /** Lets go of the hotkey, as the app quits. */
  stop(): void {
    if (this.#held && this.#accelerator) {
      this.#registry.unregister(this.#accelerator);
    }
    this.#held = false;
  }

  #tryRegister(accelerator: string): boolean {
    try {
      return this.#registry.register(accelerator, this.#run);
    } catch {
      return false;
    }
  }
}
