// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppMenuEntry } from '../../app-menu/channels.ts';
import { createAppMenu, type AppMenu, type ItemState } from './app-menu.ts';

const ENTRIES: AppMenuEntry[] = [
  {
    kind: 'item',
    id: 'page.new',
    label: 'New page',
    keys: 'Ctrl N',
    enabled: true,
  },
  { kind: 'item', id: 'window.new', label: 'New window', enabled: true },
  { kind: 'separator' },
  {
    kind: 'submenu',
    id: 'edit',
    label: 'Edit',
    items: [
      {
        kind: 'item',
        id: 'undo',
        label: 'Undo',
        keys: 'Ctrl Z',
        enabled: true,
      },
      { kind: 'item', id: 'copy', label: 'Copy', enabled: true },
    ],
  },
  { kind: 'item', id: 'sidebar', label: 'Hide sidebar', enabled: true },
  { kind: 'item', id: 'off', label: 'Nothing here', enabled: false },
];

let menu: AppMenu | undefined;
afterEach(() => {
  menu?.dispose();
  menu = undefined;
  document.body.replaceChildren();
});

async function setUp(itemState?: (id: string) => ItemState | undefined) {
  document.body.innerHTML =
    '<button id="menu-button">Menu</button><textarea id="field"></textarea>';
  const button = document.querySelector<HTMLButtonElement>('#menu-button')!;
  let changed: (entries: AppMenuEntry[]) => void = () => {};
  const source = {
    appMenu: vi.fn(async () => ENTRIES),
    onAppMenuChange: vi.fn((listener: (entries: AppMenuEntry[]) => void) => {
      changed = listener;
      return () => {};
    }),
    runMenuItem: vi.fn(),
  };
  menu = createAppMenu({ button, source, ...(itemState ? { itemState } : {}) });
  await Promise.resolve();
  return {
    button,
    source,
    menu,
    change: (next: AppMenuEntry[]) => changed(next),
  };
}

const focused = () =>
  document.activeElement?.querySelector('.app-menu-label')?.textContent;
const panels = () => document.querySelectorAll('.app-menu');
const key = (name: string, init: KeyboardEventInit = {}, type = 'keydown') => {
  const target = document.activeElement ?? document.body;
  const event = new KeyboardEvent(type, {
    key: name,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
};

describe('the app menu', () => {
  it('opens from its button on the first item and lists main’s items', async () => {
    const { button } = await setUp();
    button.click();
    expect(button.getAttribute('aria-expanded')).toBe('true');
    const top = panels()[0]!;
    expect(top.getAttribute('role')).toBe('menu');
    expect(
      [...top.querySelectorAll('.app-menu-label')].map(
        (label) => label.textContent,
      ),
    ).toEqual([
      'New page',
      'New window',
      'Edit',
      'Hide sidebar',
      'Nothing here',
    ]);
    expect(top.querySelector('kbd')?.textContent).toBe('Ctrl N');
    expect(focused()).toBe('New page');
  });

  it('moves with the arrows, Home and End, and wraps around', async () => {
    const { button } = await setUp();
    button.click();
    key('ArrowUp');
    expect(focused()).toBe('Nothing here');
    key('ArrowDown');
    expect(focused()).toBe('New page');
    key('End');
    expect(focused()).toBe('Nothing here');
    key('Home');
    key('ArrowDown');
    expect(focused()).toBe('New window');
  });

  it('jumps to the next item that starts with a typed letter', async () => {
    const { button } = await setUp();
    button.click();
    key('n');
    expect(focused()).toBe('New window');
    key('n');
    expect(focused()).toBe('Nothing here');
    key('e');
    expect(focused()).toBe('Edit');
  });

  it('opens a submenu with Right and leaves it with Left or Escape', async () => {
    const { button } = await setUp();
    button.click();
    key('e');
    const edit = document.activeElement!;
    expect(edit.getAttribute('aria-haspopup')).toBe('menu');
    key('ArrowRight');
    expect(panels()).toHaveLength(2);
    expect(edit.getAttribute('aria-expanded')).toBe('true');
    expect(focused()).toBe('Undo');
    key('ArrowLeft');
    expect(panels()).toHaveLength(1);
    expect(document.activeElement).toBe(edit);
    key('Enter');
    expect(focused()).toBe('Undo');
    key('Escape');
    expect(panels()).toHaveLength(1);
    expect(document.activeElement).toBe(edit);
  });

  it('runs an item in main once focus is back where it was', async () => {
    const { button, source } = await setUp();
    const field = document.querySelector<HTMLTextAreaElement>('#field')!;
    field.focus();
    source.runMenuItem.mockImplementation(() => {
      expect(document.activeElement).toBe(field);
    });
    button.click();
    key('e');
    key('ArrowRight');
    key('ArrowDown');
    key('Enter');
    expect(source.runMenuItem).toHaveBeenCalledWith('copy');
    expect(panels()).toHaveLength(0);
    expect(button.getAttribute('aria-expanded')).toBe('false');
  });

  it('runs a clicked item, but not one that is turned off', async () => {
    const { button, source } = await setUp();
    button.click();
    const items = [
      ...panels()[0]!.querySelectorAll<HTMLElement>('[role=menuitem]'),
    ];
    const off = items.find((item) => item.textContent === 'Nothing here')!;
    expect(off.getAttribute('aria-disabled')).toBe('true');
    off.click();
    expect(source.runMenuItem).not.toHaveBeenCalled();
    items[0]!.click();
    expect(source.runMenuItem).toHaveBeenCalledWith('page.new');
  });

  it('closes on Escape and gives focus back', async () => {
    const { button } = await setUp();
    const field = document.querySelector<HTMLTextAreaElement>('#field')!;
    field.focus();
    button.click();
    key('Escape');
    expect(panels()).toHaveLength(0);
    expect(document.activeElement).toBe(field);
  });

  it('closes on a click elsewhere', async () => {
    const { button } = await setUp();
    button.click();
    document
      .querySelector('#field')!
      .dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    expect(panels()).toHaveLength(0);
  });

  it('shows the words the window gives an item', async () => {
    const { button } = await setUp((id) =>
      id === 'sidebar'
        ? { label: 'Show sidebar' }
        : id === 'window.new'
          ? { enabled: false }
          : undefined,
    );
    button.click();
    const labels = [...document.querySelectorAll('.app-menu-label')].map(
      (label) => label.textContent,
    );
    expect(labels).toContain('Show sidebar');
    const next = document.querySelectorAll('[role=menuitem]')[1]!;
    expect(next.getAttribute('aria-disabled')).toBe('true');
  });

  it('opens on Alt pressed alone, and F10, but not with another key', async () => {
    await setUp();
    key('Alt', { altKey: true });
    key('Alt', {}, 'keyup');
    expect(panels()).toHaveLength(1);
    key('Alt', { altKey: true });
    key('Alt', {}, 'keyup');
    expect(panels()).toHaveLength(0);
    key('Alt', { altKey: true });
    key('ArrowLeft', { altKey: true });
    key('Alt', {}, 'keyup');
    expect(panels()).toHaveLength(0);
    key('Alt', { altKey: true, shiftKey: true });
    key('Alt', {}, 'keyup');
    expect(panels()).toHaveLength(0);
    key('F10');
    expect(panels()).toHaveLength(1);
  });

  it('draws the menu again when main changes it while open', async () => {
    const { button, change } = await setUp();
    button.click();
    change([{ kind: 'item', id: 'only', label: 'Only one', enabled: true }]);
    expect(panels()).toHaveLength(1);
    expect(panels()[0]!.textContent).toBe('Only one');
  });
});
