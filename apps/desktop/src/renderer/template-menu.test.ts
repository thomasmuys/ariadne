// @vitest-environment happy-dom
import type { Page } from '@ariadne/contracts';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createTemplateMenu,
  templateChoices,
  type TemplateChoice,
} from './template-menu.ts';

let n = 0;
function page(title: string, isTemplate: boolean): Page {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    parentId: null,
    title,
    position: n,
    isTemplate,
    projectId: null,
    updatedAt: '2026-12-09T00:00:00.000Z',
  };
}

describe('templateChoices', () => {
  it('offers an empty page, the user’s templates by title, then the starters', () => {
    const review = page('Weekly review', true);
    const blank = page('', true);
    const choices = templateChoices([review, page('Notes', false), blank]);
    expect(choices.map((c) => [c.label, c.group])).toEqual([
      ['Empty page', undefined],
      ['Untitled', 'Your templates'],
      ['Weekly review', undefined],
      ['Game design doc', 'Starters'],
      ['Meeting notes', undefined],
      ['Bug report', undefined],
      ['Daily note', undefined],
    ]);
    expect(choices[0]?.template).toBeUndefined();
    expect(choices[2]?.template).toEqual({ kind: 'page', id: review.id });
    expect(choices[3]?.template).toEqual({
      kind: 'starter',
      id: 'game-design-doc',
    });
  });

  it('leaves out the group of own templates when there are none', () => {
    const groups = templateChoices([page('Notes', false)]).flatMap((c) =>
      c.group ? [c.group] : [],
    );
    expect(groups).toEqual(['Starters']);
  });
});

describe('createTemplateMenu', () => {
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
    createTemplateMenu({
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
    createTemplateMenu({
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
});
