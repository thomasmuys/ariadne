// @vitest-environment happy-dom
import { createPageEditor, findStatus, type Editor } from '@ariadne/editor';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { findCountText, findKeyAction } from './find-keys.ts';
import { createPageFind } from './page-find.ts';

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

/** An editor inside a view, as a page's: a title field, then the text. */
function setup(html: string, find = createPageFind(false)) {
  const view = document.createElement('article');
  const title = document.createElement('textarea');
  const element = document.createElement('div');
  view.append(title, element);
  document.body.append(view);
  const editor = createPageEditor({ element, doc: new Y.Doc() });
  editor.commands.setContent(html);
  editors.push(editor);
  find.watch(editor);
  return { editor, find, view, title };
}

function press(target: Element, key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent('keydown', {
    key,
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(event);
  return event;
}

function type(field: HTMLInputElement, text: string): void {
  field.value = text;
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

const field = (name: string) =>
  document.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;

/** The button named `name` that shows (the Replace that opens Replace hides). */
const control = (name: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('.page-find button')].find(
    (button) =>
      !button.closest('[hidden]') &&
      (button.getAttribute('aria-label') === name ||
        button.textContent === name),
  )!;

const count = () => document.querySelector('.page-find-count')!.textContent;

const text = (editor: Editor) =>
  editor.state.doc.textBetween(0, editor.state.doc.content.size, '\n');

describe('the page find bar', () => {
  it('opens on Ctrl+F in the text, above it, and counts matches', () => {
    const { editor, find, view } = setup('<p>cat Cat dog cat</p>');
    const opened = press(editor.view.dom, 'f', { ctrlKey: true });
    expect(opened.defaultPrevented).toBe(true);
    expect(find.open).toBe(true);
    // In the view, before the text, not at the end of the window.
    expect(view.firstElementChild?.nextElementSibling?.className).toBe(
      'page-find',
    );
    expect(document.activeElement).toBe(field('Find in page'));
    type(field('Find in page'), 'cat');
    expect(count()).toBe('1 of 3');
    press(field('Find in page'), 'Enter');
    expect(count()).toBe('2 of 3');
    press(field('Find in page'), 'Enter', { shiftKey: true });
    expect(count()).toBe('1 of 3');
    control('Next match').click();
    expect(count()).toBe('2 of 3');
  });

  it('opens from the title too, and finds the selected text', () => {
    const { editor, title } = setup('<p>one two</p>');
    press(title, 'f', { ctrlKey: true });
    expect(field('Find in page').value).toBe('');
    expect(count()).toBe('');
    press(field('Find in page'), 'Escape');
    editor.commands.setTextSelection({ from: 5, to: 8 });
    press(editor.view.dom, 'f', { ctrlKey: true });
    expect(field('Find in page').value).toBe('two');
    expect(count()).toBe('1 of 1');
  });

  it('closes on Escape, selects the match and clears the marks', () => {
    const { editor, find } = setup('<p>a cat</p>');
    press(editor.view.dom, 'f', { ctrlKey: true });
    type(field('Find in page'), 'cat');
    expect(editor.view.dom.querySelector('.find-match')).not.toBeNull();
    press(field('Find in page'), 'Escape');
    expect(find.open).toBe(false);
    expect(findStatus(editor).query).toBe('');
    expect(editor.view.dom.querySelector('.find-match')).toBeNull();
    const { from, to } = editor.state.selection;
    expect(editor.state.doc.textBetween(from, to)).toBe('cat');
  });

  it('keeps the last text when it opens again', () => {
    const { editor } = setup('<p>a cat</p>');
    press(editor.view.dom, 'f', { ctrlKey: true });
    type(field('Find in page'), 'cat');
    control('Close find').click();
    editor.commands.setTextSelection(1);
    press(editor.view.dom, 'f', { ctrlKey: true });
    expect(field('Find in page').value).toBe('cat');
    expect(count()).toBe('1 of 1');
  });

  it('replaces one match on Enter and all of them as one undo step', () => {
    const { editor } = setup('<p>cat cat</p><p>cat</p>');
    press(editor.view.dom, 'h', { ctrlKey: true });
    expect(document.activeElement).toBe(field('Replace with'));
    type(field('Find in page'), 'cat');
    type(field('Replace with'), 'dog');
    press(field('Replace with'), 'Enter');
    expect(text(editor)).toBe('dog cat\ncat');
    expect(count()).toBe('1 of 2');
    control('Replace all').click();
    expect(text(editor)).toBe('dog dog\ndog');
    expect(count()).toBe('Replaced 2');
    // Nothing left: the buttons say so, and keep the focus.
    expect(control('Replace').getAttribute('aria-disabled')).toBe('true');
    editor.commands.undo();
    expect(text(editor)).toBe('dog cat\ncat');
    // Back to the count once the text changes.
    expect(count()).toBe('1 of 2');
    expect(control('Replace').getAttribute('aria-disabled')).toBe('false');
  });

  it('shows Replace from the bar, but not in a read-only editor', () => {
    const { editor } = setup('<p>cat</p>');
    press(editor.view.dom, 'f', { ctrlKey: true });
    const showReplace = control('Replace');
    expect(showReplace.getAttribute('aria-expanded')).toBe('false');
    expect(field('Replace with').closest('[hidden]')).not.toBeNull();
    showReplace.click();
    expect(field('Replace with').closest('[hidden]')).toBeNull();
    expect(showReplace.hidden).toBe(true);
    press(field('Find in page'), 'Escape');

    editor.setEditable(false);
    press(editor.view.dom, 'h', { ctrlKey: true });
    expect(field('Replace with').closest('[hidden]')).not.toBeNull();
    expect(showReplace.hidden).toBe(true);
  });

  it('follows the text as it changes and closes with the editor', () => {
    const { editor, find } = setup('<p>cat</p>');
    press(editor.view.dom, 'f', { ctrlKey: true });
    type(field('Find in page'), 'cat');
    editor.commands.insertContentAt(editor.state.doc.content.size, 'cat');
    expect(count()).toBe('1 of 2');
    editor.destroy();
    expect(find.open).toBe(false);
  });

  it('moves to the editor it is opened in, ending the find in the other', () => {
    const first = setup('<p>cat</p>');
    const second = setup('<p>cat cat</p>', first.find);
    press(first.editor.view.dom, 'f', { ctrlKey: true });
    type(field('Find in page'), 'cat');
    press(second.editor.view.dom, 'f', { ctrlKey: true });
    expect(findStatus(first.editor).query).toBe('');
    expect(findStatus(second.editor).matches).toBe(2);
    expect(document.querySelectorAll('.page-find')).toHaveLength(1);
    expect(second.view.contains(document.querySelector('.page-find'))).toBe(
      true,
    );
  });
});

describe('findKeyAction', () => {
  const key = (init: KeyboardEventInit) => new KeyboardEvent('keydown', init);

  it('reads Ctrl+F and Ctrl+H, and Cmd+F and Cmd+Option+F on a Mac', () => {
    expect(findKeyAction(key({ key: 'f', ctrlKey: true }), false)).toBe('find');
    expect(findKeyAction(key({ key: 'H', ctrlKey: true }), false)).toBe(
      'replace',
    );
    const mac = (init: KeyboardEventInit) => findKeyAction(key(init), true);
    expect(mac({ key: 'f', code: 'KeyF', metaKey: true })).toBe('find');
    expect(mac({ key: 'ƒ', code: 'KeyF', metaKey: true, altKey: true })).toBe(
      'replace',
    );
    // The letter typed, on a Dvorak layout too.
    expect(mac({ key: 'f', code: 'KeyY', metaKey: true })).toBe('find');
    expect(mac({ key: 'u', code: 'KeyF', metaKey: true })).toBeUndefined();
    // Cmd+H hides the app on a Mac.
    expect(mac({ key: 'h', code: 'KeyH', metaKey: true })).toBeUndefined();
  });

  it('leaves other keys alone', () => {
    const none = (init: KeyboardEventInit) =>
      findKeyAction(key(init), false) === undefined;
    expect(none({ key: 'f' })).toBe(true);
    expect(none({ key: 'f', ctrlKey: true, shiftKey: true })).toBe(true);
    // AltGr on Windows.
    expect(none({ key: 'f', ctrlKey: true, altKey: true })).toBe(true);
    expect(none({ key: 'g', ctrlKey: true })).toBe(true);
  });
});

describe('findCountText', () => {
  it('says nothing before a find, then the current match of how many', () => {
    expect(findCountText({ query: '', matches: 0, active: -1 })).toBe('');
    expect(findCountText({ query: 'x', matches: 0, active: -1 })).toBe(
      'No matches',
    );
    expect(findCountText({ query: 'x', matches: 12, active: 2 })).toBe(
      '3 of 12',
    );
    expect(findCountText({ query: 'x', matches: 5000, active: 0 })).toBe(
      '1 of 5000+',
    );
  });
});
