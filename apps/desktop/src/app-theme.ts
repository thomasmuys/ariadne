import { app, ipcMain, nativeTheme } from 'electron';
import { join } from 'node:path';
import type { AppWindows } from './app-windows.ts';
import type { CaptureWindow } from './capture-window.ts';
import { displaySettings, syncTheme } from './theme-sync.ts';
import type { HostClient } from './host-client.ts';
import {
  isAppearance,
  readAppearance,
  sameAppearance,
  themeInputOf,
} from './appearance.ts';
import {
  APPEARANCE_CHANNEL,
  GET_APPEARANCE_CHANNEL,
  GET_THEME_CHANNEL,
  SET_APPEARANCE_CHANNEL,
  SET_THEME_CHANNEL,
  THEME_CHANNEL,
} from './theme-channels.ts';
import { isThemeSource } from './theme.ts';
import { ThemeStore } from './theme-store.ts';

/**
 * Light, Dark or Follow system, and the accent, contrast and page font.
 * `nativeTheme.themeSource` switches every window's `prefers-color-scheme`,
 * which theme.css follows, so windows need no code to repaint for it. The
 * accent and contrast go to every window, the quick capture one too, which
 * paint the generated colours over theme.css's (`theme-colours.ts`). Native
 * backgrounds are set here. Call before the first window, so it opens in the
 * chosen theme.
 */
export function setUpTheme({
  windows,
  capture,
  client,
}: {
  client: HostClient;
  windows: AppWindows;
  capture: CaptureWindow;
}): void {
  const store = new ThemeStore(join(app.getPath('userData'), 'theme.json'));
  nativeTheme.themeSource = store.get();
  let appearance = store.appearance();
  windows.syncBackgrounds(themeInputOf(appearance));
  capture.syncTheme(themeInputOf(appearance));
  // Keeps native backgrounds in step when the theme or the OS mode changes.
  nativeTheme.on('updated', () => {
    windows.syncBackgrounds();
    capture.syncTheme();
  });

  windows.handle(GET_THEME_CHANNEL, () => nativeTheme.themeSource);
  windows.handle(SET_THEME_CHANNEL, (_event, theme) => {
    if (!isThemeSource(theme)) throw new Error('Not a theme');
    const before = current();
    setTheme(theme);
    save(before);
  });
  function setTheme(theme: typeof nativeTheme.themeSource) {
    nativeTheme.themeSource = theme;
    // The window keeps the theme even if saving fails; it is only lost at restart.
    try {
      store.set(theme);
    } catch (error) {
      console.warn('[theme] could not save the theme', error);
    }
    // Other windows show the choice too.
    windows.send(THEME_CHANNEL, theme);
  }

  // The quick capture window paints the accent too, so it may ask.
  ipcMain.handle(GET_APPEARANCE_CHANNEL, (event) => {
    if (
      !windows.isOwnFrame(event.senderFrame) &&
      !capture.isFrame(event.senderFrame)
    )
      throw new Error('Not allowed');
    return appearance;
  });
  windows.handle(SET_APPEARANCE_CHANNEL, (_event, chosen) => {
    if (!isAppearance(chosen)) throw new Error('Not an appearance');
    const before = current();
    paint(readAppearance(chosen));
    save(before);
  });
  const current = () => displaySettings(nativeTheme.themeSource, appearance);
  const save = syncTheme(
    client,
    current,
    ({ theme, accent, contrast, textSize, pageFont }) => {
      if (theme !== nativeTheme.themeSource) setTheme(theme);
      const font =
        typeof pageFont === 'string'
          ? { pageFont }
          : { pageFont: 'installed', pageFamily: pageFont.installed };
      const next = readAppearance({ accent, contrast, textSize, ...font });
      if (!sameAppearance(next, appearance)) paint(next);
    },
  );
  function paint(next: typeof appearance) {
    appearance = next;
    windows.syncBackgrounds(themeInputOf(appearance));
    capture.syncTheme(themeInputOf(appearance));
    // Like the theme, kept in the windows even if saving fails.
    try {
      store.setAppearance(appearance);
    } catch (error) {
      console.warn('[theme] could not save the appearance', error);
    }
    // Every window, the one that chose included: they all paint from this.
    windows.send(APPEARANCE_CHANNEL, appearance);
    capture.send(APPEARANCE_CHANNEL, appearance);
  }
}
