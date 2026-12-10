// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import {
  createSidebarToggle,
  isSidebarKey,
  SIDEBAR_KEY,
} from './sidebar-toggle.ts';

function memoryStorage(initial: Record<string, string> = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
    removeItem: (key: string) => void items.delete(key),
  };
}

let current: { dispose(): void } | undefined;
afterEach(() => current?.dispose());

function setup(initial: Record<string, string> = {}) {
  document.body.className = '';
  document.body.innerHTML = `
    <aside id="sidebar"><header><button id="toggle-sidebar"></button></header>
      <button id="row">Tasks</button>
      <div class="menu"><button id="in-menu">Blank page</button></div></aside>
    <main><button id="outside">Save</button></main>`;
  const button = document.querySelector<HTMLButtonElement>('#toggle-sidebar')!;
  const sidebar = document.querySelector<HTMLElement>('#sidebar')!;
  const storage = memoryStorage(initial);
  const toggle = createSidebarToggle({ button, sidebar, storage });
  current = toggle;
  return { button, storage, toggle };
}

const press = (
  init: KeyboardEventInit,
  target: EventTarget = document.body,
) => {
  const event = new KeyboardEvent('keydown', {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
};

describe('sidebar toggle', () => {
  it('starts shown, with a button named for what it does', () => {
    const { button, toggle } = setup();
    expect(toggle.collapsed).toBe(false);
    expect(document.body.classList.contains('sidebar-collapsed')).toBe(false);
    expect(button.getAttribute('aria-label')).toBe('Hide sidebar');
    expect(button.title).toBe('Hide sidebar (Ctrl \\)');
  });

  it('hides and shows the sidebar from its button and remembers the choice', () => {
    const { button, storage } = setup();
    button.click();
    expect(document.body.classList.contains('sidebar-collapsed')).toBe(true);
    expect(button.getAttribute('aria-label')).toBe('Show sidebar');
    expect(storage.items.get(SIDEBAR_KEY)).toBe('true');
    button.click();
    expect(document.body.classList.contains('sidebar-collapsed')).toBe(false);
    expect(storage.items.has(SIDEBAR_KEY)).toBe(false);
  });

  it('starts hidden when the user left it hidden', () => {
    const { button, toggle } = setup({ [SIDEBAR_KEY]: 'true' });
    expect(toggle.collapsed).toBe(true);
    expect(document.body.classList.contains('sidebar-collapsed')).toBe(true);
    expect(button.getAttribute('aria-label')).toBe('Show sidebar');
  });

  it('toggles on Ctrl+\\ and moves focus out of the hidden part', () => {
    const { button, toggle } = setup();
    document.querySelector<HTMLButtonElement>('#row')!.focus();
    const event = press({ key: '\\', code: 'Backslash', ctrlKey: true });
    expect(event.defaultPrevented).toBe(true);
    expect(toggle.collapsed).toBe(true);
    expect(document.activeElement).toBe(button);
    press({ key: '\\', code: 'Backslash', ctrlKey: true });
    expect(toggle.collapsed).toBe(false);
  });

  it('closes a menu open in the sidebar through its own Escape', () => {
    const { toggle } = setup();
    const menu = document.querySelector<HTMLElement>('.menu')!;
    const seen: string[] = [];
    menu.addEventListener('keydown', (e) => seen.push(e.key));
    document.querySelector<HTMLButtonElement>('#in-menu')!.focus();
    toggle.toggle();
    expect(seen).toEqual(['Escape']);
    toggle.toggle();
    expect(seen).toEqual(['Escape']);
  });

  it('ignores a held-down key after the first press', () => {
    const { toggle } = setup();
    press({ key: '\\', code: 'Backslash', ctrlKey: true });
    press({ key: '\\', code: 'Backslash', ctrlKey: true, repeat: true });
    expect(toggle.collapsed).toBe(true);
  });

  it('leaves focus outside the sidebar where it is', () => {
    const { toggle } = setup();
    const outside = document.querySelector<HTMLButtonElement>('#outside')!;
    outside.focus();
    toggle.toggle();
    expect(document.activeElement).toBe(outside);
  });

  it('ignores a key another handler already took', () => {
    const { toggle } = setup();
    document.addEventListener('keydown', (e) => e.preventDefault(), {
      capture: true,
      once: true,
    });
    press({ key: '\\', code: 'Backslash', ctrlKey: true });
    expect(toggle.collapsed).toBe(false);
  });
});

describe('sidebar toggle behind a dialog', () => {
  it('leaves the sidebar alone while a modal dialog is open', () => {
    const { toggle } = setup();
    document.body.insertAdjacentHTML(
      'beforeend',
      '<div class="dialog-backdrop"></div>',
    );
    press({ key: '\\', code: 'Backslash', ctrlKey: true });
    expect(toggle.collapsed).toBe(false);
  });
});

describe('isSidebarKey', () => {
  const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init);
  it('takes Ctrl with the backslash key, and nothing else', () => {
    expect(
      isSidebarKey(key({ key: '\\', code: 'Backslash', ctrlKey: true })),
    ).toBe(true);
    expect(
      isSidebarKey(key({ key: '#', code: 'Backslash', ctrlKey: true })),
    ).toBe(true);
    expect(
      isSidebarKey(key({ key: '\\', code: 'Backslash', metaKey: true })),
    ).toBe(false);
    expect(
      isSidebarKey(
        key({ key: '\\', code: 'Backslash', ctrlKey: true, shiftKey: true }),
      ),
    ).toBe(false);
    expect(
      isSidebarKey(
        key({ key: '|', code: 'Backslash', ctrlKey: true, altKey: true }),
      ),
    ).toBe(false);
    expect(isSidebarKey(key({ key: 'b', code: 'KeyB', ctrlKey: true }))).toBe(
      false,
    );
  });
});
