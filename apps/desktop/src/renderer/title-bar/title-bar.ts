import type { MenuCommand } from '../../app-menu/channels.ts';
import { PLACES_CHANGED } from '../app-history/app-history.ts';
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
  /** Stops listening to the window and main. */
  dispose(): void;
}

/** The palette command each of the menu's window items runs. */
const COMMAND_IDS: Partial<Record<MenuCommand, string>> = {
  'page.new': 'page.new',
  'history.back': 'history.back',
  'history.forward': 'history.forward',
  'needs-you': 'view.needs-you',
  settings: 'view.settings',
  shortcuts: 'shortcuts.show',
  help: 'help.open',
};

/**
 * The slim title bar (#921, docs/design.md): the menu button, Hide sidebar,
 * Back and Forward on the left, and a search box in the middle that opens
 * the Ctrl+K palette. The rest of the row moves the window and a double
 * click maximizes it; Windows and Linux draw their own window buttons over
 * its right end (`titleBarOverlay` in app-windows.ts). Back, Forward and
 * the menu's window items run the window's commands (`shell.commands`).
 */
export function createTitleBar(options: {
  root: HTMLElement;
  sidebar: HTMLElement;
  shell: Pick<Shell, 'api' | 'commands' | 'connected'>;
}): TitleBar {
  const { root, sidebar, shell } = options;
  const { api, commands } = shell;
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

  /** Whether the palette's command `id` can run now (Go back needs a place). */
  const can = (id: string) =>
    commands.list().some((command) => command.id === id);
  /** Words and states the window knows better than main. */
  const itemState = (id: string): ItemState | undefined => {
    if (id === 'sidebar') {
      return { label: toggle.collapsed ? 'Show sidebar' : 'Hide sidebar' };
    }
    if (id === 'history.back' || id === 'history.forward') {
      return { enabled: can(id) };
    }
    if (id === 'page.new' || id === 'search') {
      return { enabled: shell.connected };
    }
    return undefined;
  };
  const menu = createAppMenu({
    button: menuButton,
    source: api,
    itemState,
    runHere: (id) => (id === 'undo' || id === 'redo') && undoHere(id, mac),
  });

  /** Back, Forward and the search box follow the history and the host. */
  function refresh(): void {
    back.disabled = !can('history.back');
    forward.disabled = !can('history.forward');
    search.disabled = !shell.connected;
  }

  function run(command: MenuCommand): void {
    // Like the keys they stand for, nothing runs behind a dialog.
    if (dialogOpen()) return;
    const id = COMMAND_IDS[command];
    if (id) commands.run(id);
    else if (command === 'search') search.click();
    else if (command === 'sidebar') toggle.toggle();
  }

  back.addEventListener('click', () => commands.run('history.back'));
  forward.addEventListener('click', () => commands.run('history.forward'));
  commands.add({
    id: 'window.new',
    title: 'Open a new window',
    keywords: ['window', 'another', 'second'],
    run: () => api.runMenuItem('window.new'),
  });
  const listening = new AbortController();
  document.addEventListener(PLACES_CHANGED, refresh, {
    signal: listening.signal,
  });
  const stops = [
    api.onMenuCommand(run),
    api.onHostState(() => queueMicrotask(refresh)),
  ];

  return {
    search,
    dispose() {
      listening.abort();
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
