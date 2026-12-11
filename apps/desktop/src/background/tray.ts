import { Menu, nativeTheme, Tray } from 'electron';
import { join } from 'node:path';

/** What the tray icon and its menu do. */
export interface TrayActions {
  /** Shows Ariadne's window, from the tray or anew. */
  open(): void;
  quickCapture(): void;
  /** Opens Settings › Background. */
  settings(): void;
  /** Quits for real, asking first while agent runs work. */
  quit(): void;
  /** The quick capture hotkey (an Electron accelerator); null when off. */
  captureKey(): string | null;
}

/**
 * The icon in the notification area while Ariadne runs (epic #1012): a click
 * opens Ariadne, and its menu holds Open Ariadne, Quick capture, Settings and
 * Quit Ariadne. The icon is a one-colour glyph drawn for the taskbar's own
 * theme (`icon/make-icon.mjs`), which on Windows can differ from the apps'.
 * Call `refresh` when the quick capture hotkey changes.
 */
export function createTray(actions: TrayActions): {
  refresh(): void;
  destroy(): void;
} {
  const tray = new Tray(iconFile());
  tray.setToolTip('Ariadne');
  // Windows and macOS: a click opens, a right-click shows the menu. Linux
  // desktops show the menu on any click.
  tray.on('click', () => actions.open());

  const refresh = () => {
    const key = actions.captureKey();
    tray.setContextMenu(
      Menu.buildFromTemplate([
        { label: 'Open Ariadne', click: () => actions.open() },
        {
          label: 'Quick capture',
          // Shown only: the hotkey is global and registered on its own.
          ...(key ? { accelerator: key, registerAccelerator: false } : {}),
          click: () => actions.quickCapture(),
        },
        { type: 'separator' },
        { label: 'Settings', click: () => actions.settings() },
        { type: 'separator' },
        { label: 'Quit Ariadne', click: () => actions.quit() },
      ]),
    );
  };
  const followTheme = () => tray.setImage(iconFile());
  nativeTheme.on('updated', followTheme);
  refresh();

  return {
    refresh,
    destroy() {
      nativeTheme.off('updated', followTheme);
      tray.destroy();
    },
  };
}

/** The glyph for the taskbar's theme: .ico on Windows, .png elsewhere. */
function iconFile(): string {
  const windows = process.platform === 'win32';
  const dark = windows
    ? nativeTheme.shouldUseDarkColorsForSystemIntegratedUI
    : nativeTheme.shouldUseDarkColors;
  return join(
    import.meta.dirname,
    `tray-${dark ? 'dark' : 'light'}.${windows ? 'ico' : 'png'}`,
  );
}
