import { listen, type RendererIpc } from '../bridge-ipc.ts';

/**
 * The app menu: main keeps it as the application menu (hidden, so its keys
 * work), and each window draws it from the title bar's menu button. Main
 * describes it to a window, a window asks main to run one of its items, and
 * main asks a window to run the items that are the window's own commands.
 */

/** A window asks for the menu (`AppMenuEntry[]`). */
export const APP_MENU_CHANNEL = 'ariadne:app-menu';
/** Main sends the menu again after it changed (the quick capture hotkey). */
export const APP_MENU_CHANGED_CHANNEL = 'ariadne:app-menu-changed';
/** A window asks main to run the item with this id. */
export const RUN_MENU_ITEM_CHANNEL = 'ariadne:run-menu-item';
/** Main asks a window to run one of its own commands (`MenuCommand`). */
export const MENU_COMMAND_CHANNEL = 'ariadne:menu-command';

/** The menu's items that the window itself runs. */
export const MENU_COMMANDS = [
  'page.new',
  'search',
  'sidebar',
  'history.back',
  'history.forward',
  'needs-you',
  'settings',
  'shortcuts',
  'help',
] as const;
export type MenuCommand = (typeof MENU_COMMANDS)[number];

function isMenuCommand(value: unknown): value is MenuCommand {
  return (MENU_COMMANDS as readonly unknown[]).includes(value);
}

/** One line of the menu as a window draws it. */
export type AppMenuEntry =
  | {
      kind: 'item';
      id: string;
      label: string;
      /** The key in words for this platform, such as `Ctrl Shift N`. */
      keys?: string;
      enabled: boolean;
    }
  | { kind: 'submenu'; id: string; label: string; items: AppMenuEntry[] }
  | { kind: 'separator' };

/** A window's part: reading and running the app menu. */
export interface AppMenuApi {
  appMenu(): Promise<AppMenuEntry[]>;
  onAppMenuChange(listener: (entries: AppMenuEntry[]) => void): () => void;
  runMenuItem(id: string): void;
  onMenuCommand(listener: (command: MenuCommand) => void): () => void;
}

export function appMenuApi(ipc: RendererIpc): AppMenuApi {
  return {
    appMenu: () => ipc.invoke(APP_MENU_CHANNEL) as Promise<AppMenuEntry[]>,
    onAppMenuChange: (listener) =>
      listen<AppMenuEntry[]>(ipc, APP_MENU_CHANGED_CHANNEL, listener),
    runMenuItem: (id) => ipc.send(RUN_MENU_ITEM_CHANNEL, id),
    onMenuCommand: (listener) =>
      listen<unknown>(ipc, MENU_COMMAND_CHANNEL, (command) => {
        if (isMenuCommand(command)) listener(command);
      }),
  };
}
