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
    ).toEqual(['Your templates', 'Starters']);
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
