import { app, nativeTheme } from 'electron';
import { join } from 'node:path';
import type { AppWindows } from './app-windows.ts';
import type { CaptureWindow } from './capture-window.ts';
import {
  GET_THEME_CHANNEL,
  SET_THEME_CHANNEL,
  THEME_CHANNEL,
} from './theme-channels.ts';
import { isThemeSource } from './theme.ts';
import { ThemeStore } from './theme-store.ts';

/**
 * Light, Dark or Follow system. `nativeTheme.themeSource` switches every
 * window's `prefers-color-scheme`, which theme.css follows, so windows need
 * no code to repaint; only their native background is set here. Call before
 * the first window, so it opens in the chosen theme.
 */
export function setUpTheme({
  windows,
  capture,
}: {
  windows: AppWindows;
  capture: CaptureWindow;
}): void {
  const store = new ThemeStore(join(app.getPath('userData'), 'theme.json'));
  nativeTheme.themeSource = store.get();
  // Keeps native backgrounds in step when the theme or the OS mode changes.
  nativeTheme.on('updated', () => {
    windows.syncBackgrounds();
    capture.syncTheme();
  });

  windows.handle(GET_THEME_CHANNEL, () => nativeTheme.themeSource);
  windows.handle(SET_THEME_CHANNEL, (_event, theme) => {
    if (!isThemeSource(theme)) throw new Error('Not a theme');
    nativeTheme.themeSource = theme;
    // The window keeps the theme even if saving fails; it is only lost at restart.
    try {
      store.set(theme);
    } catch (error) {
      console.warn('[theme] could not save the theme', error);
    }
    // Other windows show the choice too.
    windows.send(THEME_CHANNEL, theme);
  });
}
