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
  | 'zoom-reset'
  | 'reopen-tab'
  | TabSwitch;

/** Keys that show another tab. */
export type TabSwitch =
  | 'next-tab'
  | 'previous-tab'
  /** Ctrl+1 to Ctrl+8: the tab at that place in the row. */
  | `tab-${TabNumber}`
  /** Ctrl+9: the last tab, however many there are. */
  | 'last-tab';

export function isTabSwitch(shortcut: BrowserShortcut): shortcut is TabSwitch {
  return (
    shortcut === 'next-tab' ||
    shortcut === 'previous-tab' ||
    shortcut === 'last-tab' ||
    /^tab-[1-8]$/.test(shortcut)
  );
}

/** The tabs Ctrl with a digit shows, counted from 1. */
export type TabNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8;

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
 * R, F, plus, minus, 0 or 1 to 9, Ctrl+Shift+T, Alt+Left and Alt+Right
 * (Cmd+[ and Cmd+] on macOS), and F5. Plus may come with Shift, which types
 * it on many keyboards. Ctrl+Tab and Ctrl+Shift+Tab use Ctrl on macOS too,
 * as other browsers there do.
 */
export function browserShortcut(
  input: KeyInput,
  mac: boolean,
): BrowserShortcut | undefined {
  if (input.type !== 'keyDown') return undefined;
  if (input.key === 'Tab') return tabStep(input);
  const command = mac ? input.meta : input.control;
  if (mac ? input.control : input.meta) return undefined;
  if (input.shift) {
    return command && !input.alt
      ? SHIFT_KEYS[input.key.toLowerCase()]
      : undefined;
  }
  if (command) {
    if (input.alt) return undefined;
    return tabNumber(input) ?? commandShortcut(input.key, mac);
  }
  if (input.alt) return mac ? undefined : ALT_KEYS[input.key];
  return input.key === 'F5' ? 'reload' : undefined;
}

/** Ctrl+Shift (Cmd+Shift on macOS) with a key. */
const SHIFT_KEYS: Record<string, BrowserShortcut> = {
  '+': 'zoom-in',
  t: 'reopen-tab',
};

/** Ctrl+Tab and Ctrl+Shift+Tab, with no other modifier. */
function tabStep(input: KeyInput): BrowserShortcut | undefined {
  if (!input.control || input.meta || input.alt) return undefined;
  return input.shift ? 'previous-tab' : 'next-tab';
}

/**
 * Ctrl with a digit from 1 to 9, read by the physical key so it works on
 * layouts where the digits take Shift (French ones type `&` for 1). The
 * keypad counts only while it types digits: with Num Lock off its 1 is End.
 */
function tabNumber(input: KeyInput): BrowserShortcut | undefined {
  const typed = /^[1-9]$/.test(input.key) ? input.key : undefined;
  const row = /^Digit([1-9])$/.exec(input.code ?? '')?.[1];
  const number = Number(row ?? typed ?? 0);
  if (number === 0) return undefined;
  return number === 9 ? 'last-tab' : `tab-${number as TabNumber}`;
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
