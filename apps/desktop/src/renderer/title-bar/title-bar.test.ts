// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { HistoryStep } from '../../app-history/channels.ts';
import type { AppMenuEntry, MenuCommand } from '../../app-menu/channels.ts';
import type { HostConnectionState } from '../../host-client.ts';
import { createCommandRegistry } from '../commands/registry.ts';
import type { Shell } from '../shell.ts';
import { createTitleBar, type TitleBar } from './title-bar.ts';

let bar: TitleBar | undefined;
afterEach(() => {
  bar?.dispose();
  bar = undefined;
  document.body.replaceChildren();
  document.body.className = '';
  localStorage.clear();
});

const ENTRIES: AppMenuEntry[] = [
  {
    kind: 'submenu',
    id: 'view',
    label: 'View',
    items: [
      { kind: 'item', id: 'sidebar', label: 'Hide sidebar', enabled: true },
      { kind: 'item', id: 'history.back', label: 'Go back', enabled: true },
    ],
  },
  {
    kind: 'submenu',
    id: 'edit',
    label: 'Edit',
    items: [{ kind: 'item', id: 'undo', label: 'Undo', enabled: true }],
  },
];

function setUp() {
  document.body.innerHTML =
    '<header id="title-bar"></header><aside id="sidebar"></aside>';
  let command: (command: MenuCommand) => void = () => {};
  let hostState: (state: HostConnectionState) => void = () => {};
  const api = {
    appMenu: async () => ENTRIES,
    onAppMenuChange: () => () => {},
    runMenuItem: vi.fn(),
    onMenuCommand: (listener: (command: MenuCommand) => void) => {
      command = listener;
      return () => {};
    },
    onHostState: (listener: (state: HostConnectionState) => void) => {
      hostState = listener;
      return () => {};
    },
  };
  bar = createTitleBar({
    root: document.querySelector('#title-bar')!,
    sidebar: document.querySelector('#sidebar')!,
    api,
  });
  const ran: string[] = [];
  const commands = createCommandRegistry(() => {});
  for (const id of [
    'page.new',
    'view.settings',
    'shortcuts.show',
    'help.open',
  ]) {
    commands.add({ id, title: id, run: () => ran.push(id) });
  }
  const steps = { back: false, forward: false };
  let changed = () => {};
  const history = {
    canStep: (step: HistoryStep) => steps[step],
    go: vi.fn(),
    onChange: (listener: () => void) => (changed = listener),
  };
  const shell = { commands, connected: true } as unknown as Shell;
  const button = (label: string) =>
    document.querySelector<HTMLButtonElement>(
      `#title-bar button[aria-label="${label}"]`,
    )!;
  return {
    api,
    bar,
    shell,
    history,
    steps,
    ran,
    button,
    connect: () => bar!.connect({ shell, history }),
    changed: () => changed(),
    menuCommand: (name: MenuCommand) => command(name),
    hostState: (state: HostConnectionState) => hostState(state),
  };
}

describe('the title bar', () => {
  it('draws the menu button, Hide sidebar, Back, Forward and the search box', () => {
    const t = setUp();
    const names = [...document.querySelectorAll('#title-bar button')].map(
      (button) => button.getAttribute('aria-label') ?? button.textContent,
    );
    expect(names).toEqual([
      'Menu',
      'Hide sidebar',
      'Go back',
      'Go forward',
      'Search or run a commandCtrl K',
    ]);
    expect(t.button('Menu').getAttribute('aria-haspopup')).toBe('menu');
    expect(t.bar.search.disabled).toBe(true);
  });

  it('turns Back and Forward on and off as the history changes', () => {
    const t = setUp();
    t.connect();
    expect(t.button('Go back').disabled).toBe(true);
    expect(t.bar.search.disabled).toBe(false);
    t.steps.back = true;
    t.changed();
    expect(t.button('Go back').disabled).toBe(false);
    expect(t.button('Go forward').disabled).toBe(true);
    t.button('Go back').click();
    expect(t.history.go).toHaveBeenCalledWith('back');
  });

  it('follows the host for the search box', async () => {
    const t = setUp();
    t.connect();
    (t.shell as { connected: boolean }).connected = false;
    t.hostState({ status: 'stopped' });
    await Promise.resolve();
    expect(t.bar.search.disabled).toBe(true);
  });

  it('runs the menu’s window items as the window’s commands', () => {
    const t = setUp();
    t.connect();
    t.menuCommand('page.new');
    t.menuCommand('settings');
    t.menuCommand('shortcuts');
    t.menuCommand('help');
    expect(t.ran).toEqual([
      'page.new',
      'view.settings',
      'shortcuts.show',
      'help.open',
    ]);
    t.menuCommand('history.forward');
    expect(t.history.go).toHaveBeenCalledWith('forward');
    t.menuCommand('sidebar');
    expect(document.body.classList.contains('sidebar-collapsed')).toBe(true);
    expect(t.button('Show sidebar')).not.toBeNull();
  });

  it('adds New window to the palette, which runs the menu’s item', () => {
    const t = setUp();
    t.connect();
    t.shell.commands.run('window.new');
    expect(t.api.runMenuItem).toHaveBeenCalledWith('window.new');
  });

  it('gives Undo from the menu to the editor that had focus', async () => {
    const t = setUp();
    t.connect();
    await Promise.resolve();
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div id="ed" contenteditable="true"></div>',
    );
    const editor = document.querySelector<HTMLElement>('#ed')!;
    const keys: string[] = [];
    editor.addEventListener('keydown', (event) => {
      keys.push(`${event.ctrlKey ? 'Ctrl+' : ''}${event.key}`);
      event.preventDefault();
    });
    editor.focus();
    t.button('Menu').click();
    const edit = [
      ...document.querySelectorAll<HTMLElement>('.app-menu [role=menuitem]'),
    ][1]!;
    edit.click();
    document
      .querySelector<HTMLElement>('.app-submenu [role=menuitem]')!
      .click();
    expect(keys).toEqual(['Ctrl+z']);
    expect(t.api.runMenuItem).not.toHaveBeenCalled();
  });

  it('runs nothing from the menu behind a dialog', () => {
    const t = setUp();
    t.connect();
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div class="dialog-backdrop"></div>',
    );
    t.menuCommand('page.new');
    expect(t.ran).toEqual([]);
  });

  it('names the sidebar item for what it does now', async () => {
    const t = setUp();
    t.connect();
    await Promise.resolve();
    t.menuCommand('sidebar');
    t.button('Menu').click();
    const view = [
      ...document.querySelectorAll<HTMLElement>('.app-menu [role=menuitem]'),
    ][0]!;
    view.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
    );
    const labels = [
      ...document.querySelectorAll('.app-submenu .app-menu-label'),
    ].map((label) => label.textContent);
    expect(labels).toEqual(['Show sidebar', 'Go back']);
    const back = document.querySelectorAll('.app-submenu [role=menuitem]')[1]!;
    expect(back.getAttribute('aria-disabled')).toBe('true');
  });
});
