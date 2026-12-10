/** What a key press does to the browser, wherever focus is in the window. */
export type BrowserShortcut =
  | 'new-tab'
  | 'close-tab'
  | 'focus-address'
  | 'back'
  | 'forward'
  | 'reload'
  | 'find'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom-reset';

/** The parts of Electron's `Input` a shortcut depends on. */
export interface KeyInput {
  type: string;
  key: string;
  control: boolean;
  meta: boolean;
  alt: boolean;
  shift: boolean;
  /** The physical key, for keys that type other characters on some layouts. */
  code?: string;
  isAutoRepeat?: boolean;
}

/**
 * The window's own command keys, with Ctrl (Cmd on macOS): K (search),
 * J (the assistant), D (Today), slash (the shortcut sheet) and backslash (hide the
 * sidebar). The renderer listens for them with `onCommandKey` and
 * `sidebar-toggle.ts`; a web page with focus would swallow them, so its tab
 * passes them on (`windowKey`).
 */
export const WINDOW_KEYS = ['k', 'j', 'd', '/', '\\'] as const;
export type WindowKey = (typeof WINDOW_KEYS)[number];

const COMMAND_KEYS: Record<string, BrowserShortcut> = {
  t: 'new-tab',
  w: 'close-tab',
  l: 'focus-address',
  r: 'reload',
  '[': 'back',
  ']': 'forward',
  f: 'find',
  '=': 'zoom-in',
  '+': 'zoom-in',
  '-': 'zoom-out',
  '0': 'zoom-reset',
};

/**
 * The browser shortcut a key press means: Ctrl (Cmd on macOS) with T, W, L,
 * R, F, plus, minus or 0, Alt+Left and Alt+Right (Cmd+[ and Cmd+] on macOS),
 * and F5. Plus may come with Shift, which types it on many keyboards.
 */
export function browserShortcut(
  input: KeyInput,
  mac: boolean,
): BrowserShortcut | undefined {
  if (input.type !== 'keyDown') return undefined;
  const command = mac ? input.meta : input.control;
  if (mac ? input.control : input.meta) return undefined;
  if (input.shift) {
    return command && !input.alt && input.key === '+' ? 'zoom-in' : undefined;
  }
  if (command) return input.alt ? undefined : commandShortcut(input.key, mac);
  if (input.alt) return mac ? undefined : ALT_KEYS[input.key];
  return input.key === 'F5' ? 'reload' : undefined;
}

const ALT_KEYS: Record<string, BrowserShortcut> = {
  ArrowLeft: 'back',
  ArrowRight: 'forward',
};

/** The shortcuts the browser bar's buttons name in their tooltips. */
export type ToolbarShortcut =
  'back' | 'forward' | 'reload' | 'new-tab' | 'zoom-reset';

const LABELS: Record<ToolbarShortcut, [other: string, mac: string]> = {
  back: ['Alt+Left', '⌘['],
  forward: ['Alt+Right', '⌘]'],
  reload: ['Ctrl+R', '⌘R'],
  'new-tab': ['Ctrl+T', '⌘T'],
  'zoom-reset': ['Ctrl+0', '⌘0'],
};

/** How a tooltip names `shortcut`: a key press `browserShortcut` reads as it. */
export function shortcutLabel(shortcut: ToolbarShortcut, mac: boolean): string {
  return LABELS[shortcut][mac ? 1 : 0];
}

/** Ctrl or Cmd with `key`; back and forward use brackets on macOS only. */
function commandShortcut(
  key: string,
  mac: boolean,
): BrowserShortcut | undefined {
  const shortcut = COMMAND_KEYS[key.toLowerCase()];
  if ((shortcut === 'back' || shortcut === 'forward') && !mac) return undefined;
  return shortcut;
}

/**
 * The window command key a key press in a web page means, if any: the
 * command key alone with one of `WINDOW_KEYS`. Backslash also counts by its
 * physical key, as `isSidebarKey` does, and slash with Shift too
 * (`shiftAllowed`).
 */
export function windowKey(
  input: KeyInput,
  mac: boolean,
): WindowKey | undefined {
  if (input.type !== 'keyDown' || input.alt) return undefined;
  if (!(mac ? input.meta : input.control)) return undefined;
  if (mac ? input.control : input.meta) return undefined;
  if (input.code === 'Backslash' && !input.shift) return '\\';
  const key = input.key.toLowerCase();
  if (input.shift && !shiftAllowed(key)) return undefined;
  return WINDOW_KEYS.find((candidate) => candidate === key);
}

/**
 * Whether a command key may come with Shift: slash takes Shift on many
 * keyboards (Shift+7 on German ones), and Ctrl+Shift+/ types `?` where it
 * doesn't, so Shift changes nothing it could mean.
 */
export function shiftAllowed(key: string): boolean {
  return key === '/';
}
