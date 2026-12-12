// @vitest-environment happy-dom
import type { Page } from '@ariadne/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMenuButton } from './menu-button.ts';
import { templateChoices, type TemplateChoice } from './template-menu.ts';

let n = 0;
function page(title: string, isTemplate: boolean): Page {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    parentId: null,
    title,
    position: n,
    isTemplate,
    isDatabase: false,
    icon: '',
    projectId: null,
    updatedAt: '2026-12-09T00:00:00.000Z',
  };
}

describe('createMenuButton', () => {
  let button: HTMLButtonElement;
  let menu: HTMLElement;
  let outside: HTMLElement;
  let chosen: TemplateChoice[];

  beforeEach(() => {
    document.body.innerHTML =
      '<button id="b"></button><div id="m"></div><p id="o"></p>';
    button = document.querySelector('#b')!;
    menu = document.querySelector('#m')!;
    outside = document.querySelector('#o')!;
    chosen = [];
    createMenuButton({
      button,
      menu,
      choices: () => templateChoices([page('Mine', true)]),
      choose: (choice) => chosen.push(choice),
    });
  });

  const items = () => [
    ...menu.querySelectorAll<HTMLElement>('[role=menuitem]'),
  ];
  const key = (target: HTMLElement, name: string) =>
    target.dispatchEvent(
      new KeyboardEvent('keydown', { key: name, bubbles: true }),
    );

  it('opens on click, focuses the first item and picks in two clicks', () => {
    expect(menu.hidden).toBe(true);
    button.click();
    expect(menu.hidden).toBe(false);
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(document.activeElement).toBe(items()[0]);
    const groups = [...menu.querySelectorAll('[role=group]')];
    expect(
      groups.map(
        (group) =>
          document.getElementById(group.getAttribute('aria-labelledby')!)
            ?.textContent,
      ),
    ).toEqual(['Your templates', 'Starters', 'Import']);
    expect(groups[1]?.querySelectorAll('[role=menuitem]')).toHaveLength(4);

    items()
      .find((item) => item.textContent === 'Game design doc')!
      .click();
    expect(chosen.map((c) => c.label)).toEqual(['Game design doc']);
    expect(menu.hidden).toBe(true);
    expect(button.getAttribute('aria-expanded')).toBe('false');
  });

  it('moves with the arrow keys, wraps, and chooses with Enter', () => {
    key(button, 'ArrowUp');
    expect(document.activeElement).toBe(items().at(-1));
    key(menu, 'ArrowDown');
    expect(document.activeElement).toBe(items()[0]);
    key(menu, 'ArrowDown');
    key(menu, 'Enter');
    expect(chosen.map((c) => c.label)).toEqual(['Mine']);
  });

  it('closes on Escape, returning focus, and on a click elsewhere', () => {
    button.click();
    key(menu, 'Escape');
    expect(menu.hidden).toBe(true);
    expect(document.activeElement).toBe(button);

    button.click();
    outside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(menu.hidden).toBe(true);
    expect(chosen).toEqual([]);
  });

  it('listens on the document only while open, so a closed view is let go', () => {
    const added = vi.spyOn(document, 'addEventListener');
    const removed = vi.spyOn(document, 'removeEventListener');
    const other = document.createElement('div');
    createMenuButton({
      button: document.createElement('button'),
      menu: other,
      choices: () => [{ label: 'Empty page' }],
      choose: () => {},
    });
    expect(added).not.toHaveBeenCalledWith('pointerdown', expect.anything());
    button.click();
    const listener = added.mock.calls.find(([type]) => type === 'pointerdown');
    expect(listener).toBeDefined();
    outside.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(menu.hidden).toBe(true);
    expect(removed).toHaveBeenCalledWith('pointerdown', listener?.[1]);
  });

  it('reads the choices again each time it opens', () => {
    const choices = vi.fn(() => [{ label: 'Empty page' }]);
    const other = document.createElement('button');
    const list = document.createElement('div');
    document.body.append(other, list);
    createMenuButton({
      button: other,
      menu: list,
      choices,
      choose: () => {},
    });
    other.click();
    other.click();
    other.click();
    expect(choices).toHaveBeenCalledTimes(2);
  });

  it('marks the chosen one in a menu of options', () => {
    const other = document.createElement('button');
    const list = document.createElement('div');
    list.id = 'projects';
    document.body.append(other, list);
    createMenuButton({
      button: other,
      menu: list,
      choices: () => [
        { label: 'All projects', checked: false },
        { label: 'Game', checked: true, group: 'Projects' },
      ],
      choose: () => {},
    });
    other.click();
    const radios = [...list.querySelectorAll('[role=menuitemradio]')];
    expect(radios.map((r) => r.getAttribute('aria-checked'))).toEqual([
      'false',
      'true',
    ]);
    expect(list.querySelector('.menu-group')?.id).toBe('projects-group-1');
  });

  it('gives the keys to the item under the pointer, so one is highlighted', () => {
    button.click();
    const [first, second] = items();
    expect(document.activeElement).toBe(first);
    const move = (target: HTMLElement, movementY: number) =>
      target.dispatchEvent(
        new PointerEvent('pointermove', { bubbles: true, movementY }),
      );
    // A pointer resting where the menu opened keeps the keys where they are.
    move(second!, 0);
    expect(document.activeElement).toBe(first);
    move(second!, 2);
    expect(document.activeElement).toBe(second);
    expect(
      items()
        .map((item) => item.tabIndex)
        .slice(0, 3),
    ).toEqual([-1, 0, -1]);
    key(second!, 'ArrowUp');
    expect(document.activeElement).toBe(first);
  });

  it('leaves the keys in a field that took them while the menu is open', () => {
    button.click();
    const field = document.createElement('input');
    outside.append(field);
    field.focus();
    items()[1]!.dispatchEvent(
      new PointerEvent('pointermove', { bubbles: true, movementY: 2 }),
    );
    expect(document.activeElement).toBe(field);
  });

  it('ends a group at a separator, and keys skip the line', () => {
    const other = document.createElement('button');
    const list = document.createElement('div');
    document.body.append(other, list);
    const picked: string[] = [];
    createMenuButton({
      button: other,
      menu: list,
      choices: () => [
        { label: 'Tests', group: 'This project' },
        { label: 'Edit…', separator: true },
      ],
      choose: (choice) => picked.push(choice.label),
    });
    other.click();
    expect([...list.children].map((child) => child.className)).toEqual([
      '',
      'menu-separator',
      'menu-item',
    ]);
    expect(list.querySelector('[role=group]')?.textContent).toBe(
      'This projectTests',
    );
    key(list.querySelector('[role=menuitem]')!, 'ArrowDown');
    key(document.activeElement as HTMLElement, 'Enter');
    expect(picked).toEqual(['Edit…']);
  });
});

describe('createMenuButton, floating', () => {
  let button: HTMLButtonElement;
  let menu: HTMLElement;
  let holder: HTMLElement;
  const width = innerWidth;
  const height = innerHeight;

  beforeEach(() => {
    document.body.innerHTML =
      '<div id="h"><button id="b">Move to…</button><div id="m"></div></div>';
    holder = document.querySelector('#h')!;
    button = document.querySelector('#b')!;
    menu = document.querySelector('#m')!;
    createMenuButton({
      button,
      menu,
      choices: () => [{ label: 'Archive' }, { label: 'A long folder name' }],
      choose: () => undefined,
      label: 'Move to',
      floating: true,
    });
    // At the window's right edge, as Move to… sits in the reader.
    button.getBoundingClientRect = () =>
      ({ left: 700, right: 760, top: 40, bottom: 64, width: 60 }) as DOMRect;
    Object.defineProperty(menu, 'offsetWidth', { value: 240 });
    Object.defineProperty(menu, 'offsetHeight', { value: 120 });
    Object.assign(window, { innerWidth: 760, innerHeight: 820 });
    return () =>
      Object.assign(window, { innerWidth: width, innerHeight: height });
  });

  it('is named for screen readers', () => {
    expect(menu.getAttribute('role')).toBe('menu');
    expect(menu.getAttribute('aria-label')).toBe('Move to');
  });

  it('opens over the view, under its button and inside the window', () => {
    const show = vi.spyOn(menu, 'showPopover');
    button.click();
    expect(menu.popover).toBe('manual');
    expect(show).toHaveBeenCalledOnce();
    expect(menu.hidden).toBe(false);
    // Shifted left so its right edge keeps 8 px from the window's.
    expect(menu.style.left).toBe(`${760 - 240 - 8}px`);
    expect(menu.style.top).toBe('68px');
    expect(menu.style.getPropertyValue('--menu-room')).toBe(
      `${820 - 64 - 4 - 8}px`,
    );
    expect(document.activeElement?.textContent).toBe('Archive');
  });

  it('opens above its button when there is more room there', () => {
    button.getBoundingClientRect = () =>
      ({ left: 10, right: 70, top: 780, bottom: 804, width: 60 }) as DOMRect;
    button.click();
    expect(menu.style.top).toBe(`${780 - 4 - 120}px`);
    expect(menu.style.left).toBe('10px');
  });

  it('leaves the top layer when it closes, and opens again', () => {
    const hide = vi.spyOn(menu, 'hidePopover');
    button.click();
    menu.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    expect(menu.hidden).toBe(true);
    expect(hide).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(button);
    button.click();
    expect(menu.hidden).toBe(false);
  });

  it('closes when what holds its button scrolls or the window resizes', () => {
    button.click();
    holder.dispatchEvent(new Event('scroll'));
    expect(menu.hidden).toBe(true);
    button.click();
    window.dispatchEvent(new Event('resize'));
    expect(menu.hidden).toBe(true);
  });

  it('stays open when something elsewhere scrolls', () => {
    const elsewhere = document.createElement('div');
    document.body.append(elsewhere);
    button.click();
    elsewhere.dispatchEvent(new Event('scroll'));
    expect(menu.hidden).toBe(false);
  });

  it('closes at the next scroll once a redraw took its button out', () => {
    const hide = vi.spyOn(menu, 'hidePopover');
    button.click();
    holder.remove();
    const elsewhere = document.createElement('div');
    document.body.append(elsewhere);
    elsewhere.dispatchEvent(new Event('scroll'));
    expect(menu.hidden).toBe(true);
    expect(hide).toHaveBeenCalledOnce();
  });

  it('stops listening once closed', () => {
    const hide = vi.spyOn(menu, 'hidePopover');
    button.click();
    button.click();
    window.dispatchEvent(new Event('resize'));
    holder.dispatchEvent(new Event('scroll'));
    expect(hide).toHaveBeenCalledOnce();
  });
});

describe('createMenuButton, floating within a panel', () => {
  const width = innerWidth;
  beforeEach(() => {
    Object.assign(window, { innerWidth: 1280 });
    return () => Object.assign(window, { innerWidth: width });
  });

  it('never runs past the panel’s right edge', () => {
    document.body.innerHTML =
      '<section id="p"><button id="b">Move to…</button><div id="m"></div></section>';
    const panel = document.querySelector<HTMLElement>('#p')!;
    const button = document.querySelector<HTMLButtonElement>('#b')!;
    const menu = document.querySelector<HTMLElement>('#m')!;
    let panelRight = 1240;
    createMenuButton({
      button,
      menu,
      choices: () => [{ label: 'Archive' }],
      choose: () => undefined,
      floating: true,
      within: () => panel,
    });
    panel.getBoundingClientRect = () =>
      ({ left: 820, right: panelRight, top: 0, bottom: 800 }) as DOMRect;
    button.getBoundingClientRect = () =>
      ({
        left: 1060,
        right: 1130,
        top: 170,
        bottom: 190,
        width: 70,
      }) as DOMRect;
    Object.defineProperty(menu, 'offsetWidth', { value: 320 });
    Object.defineProperty(menu, 'offsetHeight', { value: 120 });
    button.click();
    expect(menu.style.left).toBe(`${1240 - 8 - 320}px`);
    button.click();
    // A panel narrower than the menu: it reaches left over what is beside.
    panelRight = 1000;
    button.click();
    expect(menu.style.left).toBe(`${1000 - 8 - 320}px`);
    button.click();
    // Never past the window's left edge.
    panelRight = 200;
    button.click();
    expect(menu.style.left).toBe('8px');
    button.click();
    document.body.replaceChildren();
  });
});
