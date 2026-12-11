import type { HistoryStep } from '../../app-history/channels.ts';
import type { MenuCommand } from '../../app-menu/channels.ts';
import type { AriadneBridge } from '../../ipc.ts';
import type { AppHistory } from '../app-history/app-history.ts';
import { keyLabel } from '../commands/registry.ts';
import { el } from '../dom.ts';
import { icon, iconButton } from '../icons.ts';
import { dialogOpen } from '../modal.ts';
import { isMac, type Shell } from '../shell.ts';
import { createSidebarToggle } from '../sidebar-toggle.ts';
import { createAppMenu, type ItemState } from './app-menu.ts';

export interface TitleBar {
  /** The search box in the middle; the search palette opens from it. */
  readonly search: HTMLButtonElement;
  /** Hands the bar what its buttons and the menu's window items run. */
  connect(options: TitleBarActions): void;
  /** Stops listening to the window and main. */
  dispose(): void;
}

export interface TitleBarActions {
  shell: Shell;
  history: Pick<AppHistory, 'canStep' | 'go' | 'onChange'>;
}

/** The palette command each of the menu's window items runs. */
const COMMAND_IDS: Partial<Record<MenuCommand, string>> = {
  'page.new': 'page.new',
  settings: 'view.settings',
  shortcuts: 'shortcuts.show',
  help: 'help.open',
};

/**
 * The slim title bar (#921, docs/design.md): the menu button, Hide sidebar,
 * Back and Forward on the left, and a search box in the middle that opens
 * the Ctrl+K palette. The rest of the row moves the window and a double
 * click maximizes it; Windows and Linux draw their own window buttons over
 * its right end (`titleBarOverlay` in app-windows.ts).
 */
export function createTitleBar(options: {
  root: HTMLElement;
  sidebar: HTMLElement;
  api: Pick<
    AriadneBridge,
    | 'appMenu'
    | 'onAppMenuChange'
    | 'runMenuItem'
    | 'onMenuCommand'
    | 'onHostState'
  >;
}): TitleBar {
  const { root, sidebar, api } = options;
  const mac = isMac();
  // Room for the traffic lights, which macOS draws over the bar's left end.
  root.classList.toggle('mac', mac);
  const menuButton = iconButton('menu', 'Menu', mac ? undefined : 'Alt');
  menuButton.id = 'app-menu-button';
  const sidebarButton = iconButton('sidebar', 'Hide sidebar');
  sidebarButton.id = 'toggle-sidebar';
  const back = iconButton('chevronLeft', 'Go back', mac ? '⌘[' : 'Alt Left');
  const forward = iconButton(
    'chevronRight',
    'Go forward',
    mac ? '⌘]' : 'Alt Right',
  );
  for (const step of [back, forward]) step.disabled = true;
  const keys = keyLabel('k', mac);
  const search = el(
    'button',
    { type: 'button', className: 'title-bar-search', disabled: true },
    icon('search'),
    el(
      'span',
      { className: 'title-bar-search-text' },
      'Search or run a command',
    ),
    el('kbd', {}, keys),
  );
  search.title = `Search or run a command (${keys})`;
  root.replaceChildren(
    el(
      'div',
      { className: 'title-bar-start' },
      menuButton,
      sidebarButton,
      back,
      forward,
    ),
    search,
    el('div', { className: 'title-bar-end' }),
  );
  const toggle = createSidebarToggle({ button: sidebarButton, sidebar });

  let actions: TitleBarActions | undefined;
  /** Words and states the window knows better than main. */
  const itemState = (id: string): ItemState | undefined => {
    if (id === 'sidebar') {
      return { label: toggle.collapsed ? 'Show sidebar' : 'Hide sidebar' };
    }
    if (id === 'history.back' || id === 'history.forward') {
      return { enabled: canStep(id === 'history.back' ? 'back' : 'forward') };
    }
    if (id === 'page.new' || id === 'search') {
      return { enabled: actions?.shell.connected ?? false };
    }
    return undefined;
  };
  const menu = createAppMenu({
    button: menuButton,
    source: api,
    itemState,
    runHere: (id) => (id === 'undo' || id === 'redo') && undoHere(id, mac),
  });

  function canStep(step: HistoryStep): boolean {
    return actions?.history.canStep(step) ?? false;
  }

  /** Back, Forward and the search box follow the history and the host. */
  function refresh(): void {
    back.disabled = !canStep('back');
    forward.disabled = !canStep('forward');
    search.disabled = !(actions?.shell.connected ?? false);
  }

  function run(command: MenuCommand): void {
    // Like the keys they stand for, nothing runs behind a dialog.
    if (!actions || dialogOpen()) return;
    const { shell, history } = actions;
    const id = COMMAND_IDS[command];
    if (id) shell.commands.run(id);
    else if (command === 'search') search.click();
    else if (command === 'sidebar') toggle.toggle();
    else history.go(command === 'history.back' ? 'back' : 'forward');
  }

  back.addEventListener('click', () => actions?.history.go('back'));
  forward.addEventListener('click', () => actions?.history.go('forward'));
  const stops = [
    api.onMenuCommand(run),
    api.onHostState(() => queueMicrotask(refresh)),
  ];

  return {
    search,
    connect(next) {
      actions = next;
      next.history.onChange(refresh);
      next.shell.commands.add({
        id: 'window.new',
        title: 'Open a new window',
        keywords: ['window', 'another', 'second'],
        run: () => api.runMenuItem('window.new'),
      });
      refresh();
    },
    dispose() {
      menu.dispose();
      toggle.dispose();
      for (const stop of stops) stop();
    },
  };
}

/**
 * Undo or Redo chosen from the menu in a page or a task's description: the
 * editor keeps its own history, so it gets the key it listens for. The
 * system's undo there would undo behind the editor's back. Says whether the
 * editor took it; plain fields leave it to main's Undo.
 */
function undoHere(id: 'undo' | 'redo', mac: boolean): boolean {
  const target = document.activeElement;
  if (!(target instanceof HTMLElement) || !target.isContentEditable) {
    return false;
  }
  const key = new KeyboardEvent('keydown', {
    key: id === 'redo' && !mac ? 'y' : 'z',
    shiftKey: id === 'redo' && mac,
    ctrlKey: !mac,
    metaKey: mac,
    bubbles: true,
    cancelable: true,
  });
  target.dispatchEvent(key);
  return key.defaultPrevented;
}
