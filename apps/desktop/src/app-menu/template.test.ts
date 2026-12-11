import type { MenuItemConstructorOptions } from 'electron';
import { describe, expect, it, vi } from 'vitest';
import { MENU_COMMANDS } from './channels.ts';
import { APP_MENU_ID, appMenuTemplate } from './template.ts';

function build(mac = false, captureKey: string | null = 'Alt+Shift+Space') {
  const actions = {
    command: vi.fn(),
    newWindow: vi.fn(),
    quickCapture: vi.fn(),
    quit: vi.fn(),
    toggleMaximize: vi.fn(),
  };
  const template = appMenuTemplate({ actions, captureKey, mac });
  return { actions, template };
}

/** Every item in the menu, submenus included. */
function flat(
  items: readonly MenuItemConstructorOptions[],
): MenuItemConstructorOptions[] {
  return items.flatMap((item) => [
    item,
    ...(Array.isArray(item.submenu) ? flat(item.submenu) : []),
  ]);
}

const byId = (items: MenuItemConstructorOptions[], id: string) =>
  flat(items).find((item) => item.id === id);

describe('appMenuTemplate', () => {
  it('holds everything in one item, with Edit, View and Window inside', () => {
    const { template } = build();
    expect(template).toHaveLength(1);
    expect(template[0]?.id).toBe(APP_MENU_ID);
    const inner = template[0]?.submenu as MenuItemConstructorOptions[];
    const submenus = inner.filter((item) => Array.isArray(item.submenu));
    expect(submenus.map((item) => item.label)).toEqual([
      'Edit',
      'View',
      'Window',
    ]);
  });

  it('keeps every key the default Electron menu held', () => {
    const roles = flat(build().template).map((item) => item.role);
    for (const role of [
      'undo',
      'redo',
      'cut',
      'copy',
      'paste',
      'selectAll',
      'reload',
      'forceReload',
      'toggleDevTools',
      'resetZoom',
      'zoomIn',
      'zoomOut',
      'togglefullscreen',
      'minimize',
      'close',
    ]) {
      expect(roles).toContain(role);
    }
    // Quit keeps its key, through the app's own quit (see below).
    expect(byId(build().template, 'quit')?.accelerator).toBe('CmdOrCtrl+Q');
  });

  it('has an item for each of the window commands, which runs it', () => {
    const { template, actions } = build();
    for (const command of MENU_COMMANDS) {
      const item = byId(template, command);
      expect(item, command).toBeDefined();
      (item?.click as () => void)();
      expect(actions.command).toHaveBeenLastCalledWith(command, undefined);
    }
  });

  it('only shows the keys the window listens for itself', () => {
    const { template } = build();
    for (const id of ['search', 'sidebar', 'shortcuts', 'help']) {
      expect(byId(template, id)?.registerAccelerator).toBe(false);
    }
    // Nothing in the window takes these, so the menu does.
    for (const id of ['page.new', 'settings', 'window.new']) {
      const item = byId(template, id);
      expect(item?.accelerator).toBeTruthy();
      expect(item?.registerAccelerator).toBeUndefined();
    }
    expect(byId(template, 'capture')).toMatchObject({
      accelerator: 'Alt+Shift+Space',
      registerAccelerator: false,
    });
  });

  it('registers each key only once', () => {
    const registered = flat(build().template)
      .filter((item) => item.accelerator && item.registerAccelerator !== false)
      .map((item) => String(item.accelerator).toLowerCase());
    expect(new Set(registered).size).toBe(registered.length);
  });

  it('keeps macOS’s own items there, and only there', () => {
    const mac = flat(build(true).template).map((item) => item.role);
    for (const role of [
      'hide',
      'hideOthers',
      'unhide',
      'pasteAndMatchStyle',
      'front',
    ]) {
      expect(mac).toContain(role);
    }
    expect(flat(build(false).template).map((item) => item.role)).not.toContain(
      'hide',
    );
  });

  it('shows no key for the window’s own keys on macOS, where it would register', () => {
    const { template } = build(true);
    expect(byId(template, 'search')?.accelerator).toBeUndefined();
    expect(byId(template, 'help')?.accelerator).toBeUndefined();
  });

  it('shows Quick capture without a key when the hotkey is off', () => {
    const { template, actions } = build(false, null);
    const capture = byId(template, 'capture');
    expect(capture?.accelerator).toBeUndefined();
    (capture?.click as () => void)();
    expect(actions.quickCapture).toHaveBeenCalled();
  });

  it('quits through the app, which asks first while runs work, on Ctrl+Q', () => {
    const { template, actions } = build();
    const quit = byId(template, 'quit');
    expect(quit?.role).toBeUndefined();
    expect(quit?.accelerator).toBe('CmdOrCtrl+Q');
    (quit?.click as () => void)();
    expect(actions.quit).toHaveBeenCalled();
  });
});
