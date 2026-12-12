import { BrowserWindow, ipcMain, Menu, type BaseWindow } from 'electron';
import type { AppWindows } from '../app-windows.ts';
import {
  APP_MENU_CHANGED_CHANNEL,
  APP_MENU_CHANNEL,
  MENU_COMMAND_CHANNEL,
  RUN_MENU_ITEM_CHANNEL,
  type AppMenuEntry,
  type MenuCommand,
} from './channels.ts';
import { describeMenu, type MenuItemLike } from './describe.ts';
import { APP_MENU_ID, appMenuTemplate } from './template.ts';

export interface AppMenuOptions {
  windows: AppWindows;
  /** Opens quick capture. */
  quickCapture: () => void;
  /** The quick capture hotkey; null when off. */
  captureKey: () => string | null;
  /** Quits for real, asking first while agent runs work. */
  quit: () => void;
}

/**
 * Sets the app menu (`template.ts`) as the application menu, and lets the
 * windows draw it and run its items. Call `rebuild` when the quick capture
 * hotkey changes, so the menu shows the new one.
 */
export function setUpAppMenu(options: AppMenuOptions): { rebuild(): void } {
  const { windows } = options;
  const mac = process.platform === 'darwin';
  let menu: Menu | undefined;

  /**
   * The main window an item was chosen in, else the focused or first one;
   * none when it was chosen in another window (quick capture).
   */
  function target(window: BaseWindow | undefined): BrowserWindow | undefined {
    const chosen = window ?? windows.focusedOrFirst();
    if (!(chosen instanceof BrowserWindow) || chosen.isDestroyed()) return;
    return windows.contents().includes(chosen.webContents) ? chosen : undefined;
  }

  function command(name: MenuCommand, window: BaseWindow | undefined): void {
    target(window)?.webContents.send(MENU_COMMAND_CHANNEL, name);
  }

  function entries(): AppMenuEntry[] {
    const app = menu?.getMenuItemById(APP_MENU_ID);
    const items = (app?.submenu?.items ?? []) as unknown as MenuItemLike[];
    return describeMenu(items, mac);
  }

  function rebuild(): void {
    menu = Menu.buildFromTemplate(
      appMenuTemplate({
        mac,
        captureKey: options.captureKey(),
        actions: {
          command,
          newWindow: () => windows.createBeside(),
          quickCapture: options.quickCapture,
          quit: options.quit,
          toggleMaximize: (chosen) => {
            const window = target(chosen);
            if (window?.isMaximized()) window.unmaximize();
            else window?.maximize();
          },
        },
      }),
    );
    Menu.setApplicationMenu(menu);
    windows.send(APP_MENU_CHANGED_CHANNEL, entries());
  }

  windows.handle(APP_MENU_CHANNEL, () => entries());
  ipcMain.on(RUN_MENU_ITEM_CHANNEL, (event, id: unknown) => {
    if (!windows.isOwnFrame(event.senderFrame) || typeof id !== 'string') {
      return;
    }
    const window = BrowserWindow.fromWebContents(event.sender);
    const item = menu?.getMenuItemById(id);
    if (!window || !item?.enabled || item.submenu) return;
    // The window that asked is the focused one, as for a click in a menu bar:
    // Edit items act on its page, Window items on it.
    (item.click as (...args: unknown[]) => void)(
      undefined,
      window,
      event.sender,
    );
  });

  rebuild();
  return { rebuild };
}
