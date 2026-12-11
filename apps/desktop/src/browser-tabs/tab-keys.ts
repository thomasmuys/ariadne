import {
  isTabMove,
  isTabSwitch,
  isZoomKey,
  TAB_MOVES,
  ZOOM_KEYS,
  type BrowserShortcut,
  type TabSwitch,
} from './shortcuts.ts';
import type { ZoomChange } from './zoom.ts';

/** What browser shortcuts do to one window's tabs. */
export interface ShortcutTabs {
  /**
   * Steps the shown tab back or forward through its pages; false when the
   * browser is hidden or the tab has no page that way.
   */
  stepHistory(step: 'back' | 'forward'): boolean;
  /** Steps through the places the window showed instead. */
  stepWindow(step: 'back' | 'forward'): void;
  /** Opens a new tab with the cursor in the address bar. */
  newTab(): void;
  focusAddress(): void;
  /** Opens the tab closed last again. */
  reopen(): void;
  /** Closes a tab the user closed, keeping it to reopen. */
  close(id: string): void;
  move(id: string, by: -1 | 1): void;
  switchTo(key: TabSwitch): void;
  find(id: string): void;
  zoom(id: string, change: ZoomChange): void;
  /** Reloads the tab's page, or asks to print it. */
  run(type: 'reload' | 'print', id: string): void;
}

/**
 * Runs a browser shortcut on the window's tabs, `active` the one shown.
 * A held key (`repeat`) steps through history, but never reopens, prints
 * or leaves the tab more than once.
 */
export function runShortcut(
  tabs: ShortcutTabs,
  shortcut: BrowserShortcut,
  active: string | undefined,
  repeat: boolean,
): void {
  if (shortcut === 'back' || shortcut === 'forward') {
    if (!tabs.stepHistory(shortcut) && !repeat) tabs.stepWindow(shortcut);
  } else if (shortcut === 'new-tab') tabs.newTab();
  else if (shortcut === 'focus-address') tabs.focusAddress();
  else if (shortcut === 'reopen-tab') {
    if (!repeat) tabs.reopen();
  } else if (active) onTab(tabs, shortcut, active, repeat);
}

/** Runs a shortcut that acts on the shown tab. */
function onTab(
  tabs: ShortcutTabs,
  shortcut: Exclude<
    BrowserShortcut,
    'back' | 'forward' | 'new-tab' | 'focus-address' | 'reopen-tab'
  >,
  active: string,
  repeat: boolean,
): void {
  if (shortcut === 'close-tab') tabs.close(active);
  else if (isTabMove(shortcut)) tabs.move(active, TAB_MOVES[shortcut]);
  else if (isTabSwitch(shortcut)) tabs.switchTo(shortcut);
  else if (shortcut === 'find') tabs.find(active);
  else if (isZoomKey(shortcut)) tabs.zoom(active, ZOOM_KEYS[shortcut]);
  else if (shortcut === 'reload' || !repeat) tabs.run(shortcut, active);
}
