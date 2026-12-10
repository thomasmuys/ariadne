// @vitest-environment happy-dom
import { createPageEditor, type Editor } from '@ariadne/editor';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  createPageOutline,
  currentSection,
  MIN_PAGE_WIDTH,
  OUTLINE_KEY,
  OUTLINE_ROOM,
} from './page-outline.ts';

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => void values.set(key, value),
    removeItem: (key: string) => void values.delete(key),
    values,
  };
}

/** Sets the sizes happy-dom leaves at 0, for the outline's room check. */
function size(element: HTMLElement, prop: string, value: number): void {
  Object.defineProperty(element, prop, { configurable: true, value });
}

const FIVE =
  '<h1>One</h1><p>a</p><h2>Two</h2><h2>Three</h2><h3>Four</h3><p>b</p><h2>Five</h2>';

function setup(html = FIVE, storage = memoryStorage()) {
  const scroller = document.createElement('main');
  const page = document.createElement('article');
  const button = document.createElement('button');
  const element = document.createElement('div');
  const root = document.createElement('nav');
  root.id = 'page-outline';
  root.hidden = true;
  page.append(button, element, root);
  scroller.append(page);
  document.body.append(scroller);
  const outline = createPageOutline({
    button,
    root,
    page,
    scroller,
    storage,
  });
  const editor = createPageEditor({ element, doc: new Y.Doc() });
  editor.commands.setContent(html);
  editors.push(editor);
  outline.watch(editor);
  return { outline, editor, button, root, page, scroller, storage };
}

const items = (root: HTMLElement) => [
  ...root.querySelectorAll<HTMLButtonElement>('.page-outline-item'),
];

/** Makes the window wide or narrow, as the page view sees it. */
function setWidth(
  { scroller, outline }: ReturnType<typeof setup>,
  wide: boolean,
) {
  size(scroller, 'clientWidth', MIN_PAGE_WIDTH + OUTLINE_ROOM - (wide ? 0 : 1));
  outline.measure();
}

describe('the page outline', () => {
  it('lists the headings and goes to the fourth one on a click', () => {
    const scrolled = vi.fn();
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(scrolled);
    const { editor, button, root, page } = setup();
    expect(root.hidden).toBe(true);
    expect(page.dataset.outline).toBeUndefined();
    expect(button.getAttribute('aria-expanded')).toBe('false');
    button.click();
    expect(root.hidden).toBe(false);
    expect(root.dataset.mode).toBe('beside');
    expect(page.dataset.outline).toBe('beside');
    expect(button.getAttribute('aria-expanded')).toBe('true');
    expect(items(root).map((item) => item.textContent)).toEqual([
      'One',
      'Two',
      'Three',
      'Four',
      'Five',
    ]);
    expect(items(root)[3]!.className).toContain('level-3');
    items(root)[3]!.click();
    expect(editor.state.selection.$from.parent.textContent).toBe('Four');
    expect(scrolled).toHaveBeenCalledTimes(1);
    expect(scrolled.mock.contexts[0]).toHaveProperty('textContent', 'Four');
  });

  it('remembers that it shows beside pages', () => {
    const storage = memoryStorage();
    const first = setup(FIVE, storage);
    first.button.click();
    expect(storage.values.get(OUTLINE_KEY)).toBe('open');
    document.body.replaceChildren();
    const again = setup(FIVE, storage);
    expect(again.root.hidden).toBe(false);
    again.button.click();
    expect(again.root.hidden).toBe(true);
    expect(storage.values.has(OUTLINE_KEY)).toBe(false);
  });

  it('follows edits, keeping the focused row', async () => {
    const { editor, button, root } = setup();
    button.click();
    const third = items(root)[2]!;
    third.focus();
    editor.commands.setContent('<h2>Only</h2><h2></h2><h1>New</h1>');
    await new Promise((resolve) => requestAnimationFrame(resolve));
    expect(items(root).map((item) => item.textContent)).toEqual([
      'Only',
      'Untitled heading',
      'New',
    ]);
    expect(items(root)[2]).toBe(third);
    expect(document.activeElement).toBe(third);
  });

  it('says where headings show on a page without any', () => {
    const { button, root } = setup('<p>Just text</p>');
    button.click();
    expect(items(root)).toHaveLength(0);
    expect(root.querySelector('.empty-state')?.hasAttribute('hidden')).toBe(
      false,
    );
  });

  it('stays hidden in a narrow window until opened, then closes after a pick', () => {
    vi.spyOn(Element.prototype, 'scrollIntoView').mockImplementation(() => {});
    const storage = memoryStorage({ [OUTLINE_KEY]: 'open' });
    const setupResult = setup(FIVE, storage);
    const { button, root } = setupResult;
    expect(root.hidden).toBe(false);
    setWidth(setupResult, false);
    expect(root.hidden).toBe(true);
    button.click();
    expect(root.hidden).toBe(false);
    expect(root.dataset.mode).toBe('over');
    // Over the page, the page keeps its place.
    expect(setupResult.page.dataset.outline).toBeUndefined();
    // Opening it puts the keys on the current section; a pick closes it.
    expect(document.activeElement).toBe(root.querySelector('[aria-current]'));
    items(root)[1]!.click();
    expect(root.hidden).toBe(true);
    // The choice for wide windows is untouched.
    expect(storage.values.get(OUTLINE_KEY)).toBe('open');
    setWidth(setupResult, true);
    expect(root.hidden).toBe(false);
  });

  it('closes over the page on Escape, back to the button', () => {
    const setupResult = setup();
    const { button, root } = setupResult;
    setWidth(setupResult, false);
    button.click();
    const key = (name: string) =>
      document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: name, bubbles: true }),
      );
    key('Home');
    expect(document.activeElement).toBe(items(root)[0]);
    key('ArrowDown');
    expect(document.activeElement).toBe(items(root)[1]);
    key('End');
    expect(document.activeElement).toBe(items(root)[4]);
    key('Escape');
    expect(root.hidden).toBe(true);
    expect(document.activeElement).toBe(button);
  });

  it('hides when the page closes, keeping the keys on the button', () => {
    const { editor, button, root } = setup();
    button.click();
    items(root)[1]!.focus();
    editor.destroy();
    expect(root.hidden).toBe(true);
    expect(document.activeElement).toBe(button);
  });

  it('moves the keys to the button when the window narrows under them', () => {
    const setupResult = setup();
    const { button, root } = setupResult;
    button.click();
    items(root)[2]!.focus();
    setWidth(setupResult, false);
    expect(root.hidden).toBe(true);
    expect(document.activeElement).toBe(button);
  });

  it('opens over the page on the shared menu box', () => {
    const setupResult = setup();
    const { button, root } = setupResult;
    expect(root.classList.contains('menu')).toBe(false);
    setWidth(setupResult, false);
    button.click();
    expect(root.classList.contains('menu')).toBe(true);
    button.click();
    setWidth(setupResult, true);
    button.click();
    expect(root.classList.contains('menu')).toBe(false);
  });
});

describe('the current section', () => {
  it('is the last heading at or above the line, or the first', () => {
    expect(currentSection([], 100)).toBe(-1);
    expect(currentSection([150, 400], 100)).toBe(0);
    expect(currentSection([-500, 20, 100, 300], 100)).toBe(2);
    expect(currentSection([-500, -20], 100)).toBe(1);
  });
});
