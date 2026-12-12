import type { BaseWindow, MenuItemConstructorOptions } from 'electron';
import type { MenuCommand } from './channels.ts';

/**
 * What the menu's own items do. `window` is the window the item was chosen
 * in, when Electron knows one; otherwise the focused window counts.
 */
interface AppMenuActions {
  /** Runs one of the window's commands. */
  command(command: MenuCommand, window: BaseWindow | undefined): void;
  newWindow(): void;
  quickCapture(): void;
  /** Quits for real; asks first while agent runs work (background/quit.ts). */
  quit(): void;
  /** Maximizes the window, or restores it when it is maximized. */
  toggleMaximize(window: BaseWindow | undefined): void;
}

export interface AppMenuOptions {
  actions: AppMenuActions;
  /** The quick capture hotkey (an Electron accelerator); null when off. */
  captureKey: string | null;
  mac: boolean;
}

/** The id of the one top-level item, whose items the menu button lists. */
export const APP_MENU_ID = 'app';

const SEPARATOR: MenuItemConstructorOptions = { type: 'separator' };

/**
 * The app menu: one item named Ariadne holding every command, with Edit,
 * View and Window as submenus (#921). It stays the application menu, hidden
 * on Windows and Linux, so every key it holds keeps working wherever focus
 * is; the title bar's menu button draws the same items, so the two can't
 * drift. Keys the window already listens for itself (Ctrl+K, F1) are only
 * shown here, never registered, so they don't run twice. On macOS, where
 * such a key can't be left unregistered, they show no key at all.
 */
export function appMenuTemplate({
  actions,
  captureKey,
  mac,
}: AppMenuOptions): MenuItemConstructorOptions[] {
  /** An item the window runs; `keys` is shown, not registered. */
  const command = (
    id: MenuCommand,
    label: string,
    keys?: string,
  ): MenuItemConstructorOptions => ({
    id,
    label,
    ...(keys && !mac ? { accelerator: keys, registerAccelerator: false } : {}),
    click: (_item, window) => actions.command(id, window),
  });
  return [
    {
      id: APP_MENU_ID,
      label: 'Ariadne',
      submenu: [
        {
          // Registered: nothing in the window listens for Ctrl+N.
          ...command('page.new', 'New page'),
          accelerator: 'CmdOrCtrl+N',
        },
        {
          id: 'window.new',
          label: 'New window',
          accelerator: 'CmdOrCtrl+Shift+N',
          click: () => actions.newWindow(),
        },
        {
          id: 'capture',
          label: 'Quick capture',
          // The hotkey is global and registered on its own (quick-capture.ts).
          ...(captureKey
            ? { accelerator: captureKey, registerAccelerator: false }
            : {}),
          click: () => actions.quickCapture(),
        },
        SEPARATOR,
        { id: 'edit', label: 'Edit', submenu: editItems(mac) },
        { id: 'view', label: 'View', submenu: viewItems(mac, command) },
        { id: 'window', label: 'Window', submenu: windowItems(actions, mac) },
        SEPARATOR,
        {
          ...command('settings', 'Settings'),
          accelerator: 'CmdOrCtrl+,',
        },
        command('shortcuts', 'Keyboard shortcuts', 'CmdOrCtrl+/'),
        command('help', 'Help and guide', 'F1'),
        SEPARATOR,
        // macOS's own app menu items, with their usual keys.
        ...(mac
          ? ([
              { id: 'hide', role: 'hide' },
              { id: 'hide-others', role: 'hideOthers' },
              { id: 'unhide', role: 'unhide' },
              SEPARATOR,
            ] satisfies MenuItemConstructorOptions[])
          : []),
        {
          id: 'quit',
          label: 'Quit Ariadne',
          accelerator: 'CmdOrCtrl+Q',
          click: () => actions.quit(),
        },
      ],
    },
  ];
}

/** Electron's own Edit items, with their usual keys written out to show them. */
function editItems(mac: boolean): MenuItemConstructorOptions[] {
  return [
    { id: 'undo', role: 'undo', accelerator: 'CmdOrCtrl+Z' },
    {
      id: 'redo',
      role: 'redo',
      accelerator: mac ? 'Shift+Cmd+Z' : 'Ctrl+Y',
    },
    SEPARATOR,
    { id: 'cut', role: 'cut', accelerator: 'CmdOrCtrl+X' },
    { id: 'copy', role: 'copy', accelerator: 'CmdOrCtrl+C' },
    { id: 'paste', role: 'paste', accelerator: 'CmdOrCtrl+V' },
    ...(mac
      ? [
          {
            id: 'paste-and-match-style',
            role: 'pasteAndMatchStyle',
            accelerator: 'Shift+Alt+Cmd+V',
          } satisfies MenuItemConstructorOptions,
        ]
      : []),
    SEPARATOR,
    {
      id: 'select-all',
      role: 'selectAll',
      label: 'Select all',
      accelerator: 'CmdOrCtrl+A',
    },
  ];
}

function viewItems(
  mac: boolean,
  command: (
    id: MenuCommand,
    label: string,
    keys?: string,
  ) => MenuItemConstructorOptions,
): MenuItemConstructorOptions[] {
  return [
    command('search', 'Search or run a command', 'CmdOrCtrl+K'),
    command('sidebar', 'Hide sidebar', 'CmdOrCtrl+\\'),
    command('history.back', 'Go back', 'Alt+Left'),
    command('history.forward', 'Go forward', 'Alt+Right'),
    command('needs-you', 'Needs you', 'CmdOrCtrl+Shift+U'),
    SEPARATOR,
    {
      id: 'zoom-in',
      role: 'zoomIn',
      label: 'Zoom in',
      accelerator: 'CmdOrCtrl+Plus',
    },
    {
      id: 'zoom-out',
      role: 'zoomOut',
      label: 'Zoom out',
      accelerator: 'CmdOrCtrl+-',
    },
    {
      id: 'zoom-reset',
      role: 'resetZoom',
      label: 'Actual size',
      accelerator: 'CmdOrCtrl+0',
    },
    SEPARATOR,
    {
      id: 'full-screen',
      role: 'togglefullscreen',
      label: 'Full screen',
      accelerator: mac ? 'Ctrl+Cmd+F' : 'F11',
    },
    SEPARATOR,
    {
      id: 'reload',
      role: 'reload',
      label: 'Reload window',
      accelerator: 'CmdOrCtrl+R',
    },
    {
      id: 'force-reload',
      role: 'forceReload',
      label: 'Reload window without cache',
      accelerator: 'Shift+CmdOrCtrl+R',
    },
    {
      id: 'dev-tools',
      role: 'toggleDevTools',
      label: 'Developer tools',
      accelerator: mac ? 'Alt+Cmd+I' : 'Ctrl+Shift+I',
    },
  ];
}

function windowItems(
  actions: AppMenuActions,
  mac: boolean,
): MenuItemConstructorOptions[] {
  return [
    {
      id: 'minimize',
      role: 'minimize',
      label: 'Minimize',
      accelerator: 'CmdOrCtrl+M',
    },
    {
      id: 'maximize',
      label: 'Maximize or restore',
      click: (_item, window) => actions.toggleMaximize(window),
    },
    SEPARATOR,
    {
      id: 'close',
      role: 'close',
      label: 'Close window',
      accelerator: 'CmdOrCtrl+W',
    },
    ...(mac
      ? [
          SEPARATOR,
          { id: 'front', role: 'front' } satisfies MenuItemConstructorOptions,
        ]
      : []),
  ];
}
