/** What a key press does to the browser, wherever focus is in the window. */
export type BrowserShortcut =
  'new-tab' | 'close-tab' | 'focus-address' | 'back' | 'forward' | 'reload';

/** The parts of Electron's `Input` a shortcut depends on. */
export interface KeyInput {
  type: string;
  key: string;
  control: boolean;
  meta: boolean;
  alt: boolean;
  shift: boolean;
}

const COMMAND_KEYS: Record<string, BrowserShortcut> = {
  t: 'new-tab',
  w: 'close-tab',
  l: 'focus-address',
  r: 'reload',
  '[': 'back',
  ']': 'forward',
};

/**
 * The browser shortcut a key press means: Ctrl (Cmd on macOS) with T, W, L
 * or R, Alt+Left and Alt+Right (Cmd+[ and Cmd+] on macOS), and F5.
 */
export function browserShortcut(
  input: KeyInput,
  mac: boolean,
): BrowserShortcut | undefined {
  if (input.type !== 'keyDown' || input.shift) return undefined;
  const command = mac ? input.meta : input.control;
  if (mac ? input.control : input.meta) return undefined;
  if (command) return input.alt ? undefined : commandShortcut(input.key, mac);
  if (input.alt) return mac ? undefined : ALT_KEYS[input.key];
  return input.key === 'F5' ? 'reload' : undefined;
}

const ALT_KEYS: Record<string, BrowserShortcut> = {
  ArrowLeft: 'back',
  ArrowRight: 'forward',
};

/** Ctrl or Cmd with `key`; back and forward use brackets on macOS only. */
function commandShortcut(
  key: string,
  mac: boolean,
): BrowserShortcut | undefined {
  const shortcut = COMMAND_KEYS[key.toLowerCase()];
  if ((shortcut === 'back' || shortcut === 'forward') && !mac) return undefined;
  return shortcut;
}
