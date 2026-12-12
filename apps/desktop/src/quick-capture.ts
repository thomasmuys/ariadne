import type { CapturedWebPage } from '@ariadne/contracts';
import { app, globalShortcut, ipcMain, type BrowserWindow } from 'electron';
import { join } from 'node:path';
import type { AppWindows } from './app-windows.ts';
import { CaptureShortcut } from './capture-shortcut.ts';
import { CaptureShortcutStore } from './capture-shortcut-store.ts';
import { offeredWebPage } from './capture-web-page.ts';
import type { CaptureWindow } from './capture-window.ts';
import type { PageClip } from './browser-tabs/browser-state.ts';
import {
  CAPTURE_HEIGHT_CHANNEL,
  CAPTURE_SHORTCUT_CHANNEL,
  CAPTURE_SHOWN_CHANNEL,
  CAPTURE_WEB_PAGE_CHANNEL,
  CLOSE_CAPTURE_CHANNEL,
  GET_CAPTURE_SHORTCUT_CHANNEL,
  OPEN_CAPTURE_CHANNEL,
  SET_CAPTURE_SHORTCUT_CHANNEL,
} from './capture-channels.ts';

/**
 * Quick capture: the global hotkey and the IPC that opens, closes and
 * configures the capture window. When another app holds the hotkey, the
 * sidebar says so and offers another; a dialog at every start helped nobody,
 * since Windows cannot say which app holds a hotkey.
 */
export function setUpQuickCapture({
  windows,
  capture,
  frontPage,
  onShortcutChange,
}: {
  windows: AppWindows;
  capture: CaptureWindow;
  /** The user's web page showing in `window`, if its browser shows. */
  frontPage: (window: BrowserWindow) => Promise<PageClip | undefined>;
  /** The hotkey changed, or was turned off (the app menu shows it). */
  onShortcutChange: () => void;
}): {
  start: () => void;
  accelerator: () => string | null;
  show: () => void;
} {
  /** The web page in front as the window last opened, read once per open. */
  let webPage: Promise<CapturedWebPage | null> = Promise.resolve(null);
  const show = () => {
    // Asked before the capture window takes the focus from Ariadne's.
    const front = windows.focused();
    webPage = front
      ? frontPage(front).then(offeredWebPage, () => null)
      : Promise.resolve(null);
    capture.show();
    // Its page reads the web page and projects again; a window that shows
    // again does not always get a focus event (seen under Linux).
    capture.send(CAPTURE_SHOWN_CHANNEL, null);
  };

  const shortcut = new CaptureShortcut({
    store: new CaptureShortcutStore(
      join(app.getPath('userData'), 'quick-capture.json'),
    ),
    registry: {
      register: (accelerator, run) => globalShortcut.register(accelerator, run),
      unregister: (accelerator) => globalShortcut.unregister(accelerator),
    },
    platform: process.platform,
    run: () => (capture.isFocused() ? capture.hide() : show()),
  });

  ipcMain.on(CLOSE_CAPTURE_CHANNEL, (event) => {
    if (capture.isFrame(event.senderFrame)) capture.hide();
  });
  ipcMain.on(CAPTURE_HEIGHT_CHANNEL, (event, height) => {
    if (capture.isFrame(event.senderFrame) && typeof height === 'number')
      capture.setHeight(height);
  });
  ipcMain.handle(CAPTURE_WEB_PAGE_CHANNEL, (event) => {
    if (!capture.isFrame(event.senderFrame)) throw new Error('Not allowed');
    return webPage;
  });
  ipcMain.on(OPEN_CAPTURE_CHANNEL, (event) => {
    if (windows.isOwnFrame(event.senderFrame) && app.isReady()) show();
  });
  windows.handle(GET_CAPTURE_SHORTCUT_CHANNEL, () => shortcut.state());
  windows.handle(SET_CAPTURE_SHORTCUT_CHANNEL, (_event, accelerator) => {
    if (accelerator !== null && typeof accelerator !== 'string') {
      throw new Error('Not a shortcut');
    }
    const result = shortcut.set(accelerator);
    // Other windows show the hotkey too.
    if (result.ok) {
      windows.send(CAPTURE_SHORTCUT_CHANNEL, result.state);
      onShortcutChange();
    }
    return result;
  });
  app.on('will-quit', () => shortcut.stop());

  return {
    show,
    accelerator: () => shortcut.state().accelerator,
    /** Registers the hotkey; call once the app is ready, before the first window asks for it. */
    start: () => {
      // A taken hotkey is shown in the sidebar, never in a dialog.
      if (shortcut.start().status === 'taken') {
        console.warn(
          '[capture] the quick capture hotkey is taken by another app',
        );
      }
    },
  };
}
