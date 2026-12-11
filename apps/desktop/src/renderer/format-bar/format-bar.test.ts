// @vitest-environment happy-dom
import { createPageEditor, type Editor } from '@ariadne/editor';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { onAction } from '../tips/actions.ts';
import {
  createFormatBar,
  type FormatBarAskAi,
  type SelectionAction,
} from './format-bar.ts';

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function setup(
  html: string,
  actions?: SelectionAction[],
  askAi?: FormatBarAskAi,
) {
  const element = document.createElement('div');
  document.body.append(element);
  const editor = createPageEditor({ element, doc: new Y.Doc() });
  editor.commands.setContent(html);
  editors.push(editor);
  const formatBar = createFormatBar(false, askAi);
  formatBar.watch(editor, actions);
  const bar = document.querySelector<HTMLElement>('.format-bar')!;
  return { editor, bar, formatBar };
}

/** Focuses the editor and selects the first `text` in it. */
function select(editor: Editor, text: string): void {
  let found: { from: number; to: number } | undefined;
  editor.state.doc.descendants((node, pos) => {
    const at = node.isText ? (node.text?.indexOf(text) ?? -1) : -1;
    if (!found && at >= 0)
      found = { from: pos + at, to: pos + at + text.length };
  });
  editor.view.focus();
  editor.commands.setTextSelection(found!);
}

const named = (bar: HTMLElement, name: string) =>
  [...bar.querySelectorAll<HTMLButtonElement>('button, .picker')].find(
    (button) =>
      button.getAttribute('aria-label') === name || button.textContent === name,
  )!;

function press(target: Element, key: string, init: KeyboardEventInit = {}) {
  target.dispatchEvent(
    new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
      ...init,
    }),
  );
}

describe('the format bar', () => {
  it('shows over selected text and hides when the selection is empty', () => {
    const { editor, bar } = setup('<p>one two</p>');
    expect(bar.hidden).toBe(true);
    select(editor, 'two');
    expect(bar.hidden).toBe(false);
    expect(bar.getAttribute('role')).toBe('toolbar');
    editor.commands.setTextSelection(2);
    expect(bar.hidden).toBe(true);
  });

  it('formats the selection and shows which marks it has', () => {
    const { editor, bar } = setup('<p>one two</p>');
    select(editor, 'two');
    const bold = named(bar, 'Bold');
    expect(bold.title).toBe('Bold (Ctrl+B)');
    expect(bold.getAttribute('aria-keyshortcuts')).toBe('Control+B');
    bold.click();
    expect(editor.getHTML()).toContain('<strong>two</strong>');
    expect(bold.getAttribute('aria-pressed')).toBe('true');
    named(bar, 'Highlight').click();
    expect(editor.getHTML()).toContain('<mark>two</mark>');
  });

  it('makes the selected word a link from the address typed', async () => {
    const { editor, bar } = setup('<p>read the docs</p>');
    select(editor, 'docs');
    named(bar, 'Link').click();
    const input = bar.querySelector<HTMLInputElement>('input')!;
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute('aria-label')).toBe('Link address');
    input.value = 'example.com/docs';
    bar.querySelector('form')!.requestSubmit();
    expect(editor.getHTML()).toContain(
      'href="https://example.com/docs">docs</a>',
    );
    // Tiptap focuses the editor a frame later.
    await vi.waitFor(() => expect(editor.isFocused).toBe(true));
  });

  it('refuses an address that is not a web or mail address', () => {
    const { editor, bar } = setup('<p>read the docs</p>');
    select(editor, 'docs');
    press(editor.view.dom, 'k', { ctrlKey: true, shiftKey: true });
    const input = bar.querySelector<HTMLInputElement>('input')!;
    expect(document.activeElement).toBe(input);
    input.value = 'javascript:alert(1)';
    bar.querySelector('form')!.requestSubmit();
    expect(editor.getHTML()).not.toContain('<a');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(bar.textContent).toContain('Type a web address');
  });

  it('is reached with Alt+F10, walked with the arrows and left with Escape', async () => {
    const { editor, bar } = setup('<p>one two</p>');
    select(editor, 'two');
    press(editor.view.dom, 'F10', { altKey: true });
    expect(document.activeElement).toBe(named(bar, 'Bold'));
    press(document.activeElement!, 'ArrowRight');
    console.log(document.activeElement?.outerHTML.slice(0, 80));
    expect(document.activeElement).toBe(named(bar, 'Italic'));
    press(document.activeElement!, 'ArrowLeft');
    press(document.activeElement!, 'ArrowLeft');
    expect(document.activeElement?.getAttribute('aria-label')).toBe(
      'Turn into',
    );
    press(document.activeElement!, 'Home');
    press(document.activeElement!, 'Enter');
    press(document.activeElement!, 'Escape');
    await vi.waitFor(() => expect(editor.isFocused).toBe(true));
    const { from, to } = editor.state.selection;
    expect(editor.state.doc.textBetween(from, to)).toBe('two');
  });

  it('turns the selected line into a heading', () => {
    const { editor, bar } = setup('<p>Plan</p>');
    select(editor, 'Plan');
    const turn = named(bar, 'Turn into');
    expect(turn.textContent).toBe('Text');
    turn.click();
    const option = [...bar.querySelectorAll('[role="option"]')].find(
      (item) => item.textContent === 'Heading 2',
    ) as HTMLElement;
    option.click();
    expect(editor.getHTML()).toContain('<h2>Plan</h2>');
  });

  it('shows the editor’s own actions while they are available', () => {
    const run = vi.fn();
    let online = true;
    const { editor, bar } = setup('<p>buy milk</p>', [
      { text: 'Make task', title: 'Make a task', available: () => online, run },
    ]);
    select(editor, 'milk');
    named(bar, 'Make task').click();
    expect(run).toHaveBeenCalledOnce();
    online = false;
    editor.commands.setTextSelection({ from: 1, to: 4 });
    expect(named(bar, 'Make task').hidden).toBe(true);
  });

  it('closes the link field when the text is clicked again', async () => {
    const { editor, bar } = setup('<p>read the docs</p>');
    select(editor, 'docs');
    named(bar, 'Link').click();
    const form = bar.querySelector('form')!;
    expect(form.hidden).toBe(false);
    editor.view.focus();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(form.hidden).toBe(true);
    expect(bar.hidden).toBe(false);
  });

  it('stays away after Escape until the selection changes', () => {
    const { editor, bar } = setup('<p>one two three</p>');
    select(editor, 'two');
    press(editor.view.dom, 'Escape');
    expect(bar.hidden).toBe(true);
    // Another window's edit is a transaction too.
    editor.view.dispatch(editor.state.tr.setMeta('remote', true));
    expect(bar.hidden).toBe(true);
    select(editor, 'three');
    expect(bar.hidden).toBe(false);
  });

  it('reports when a mark comes from the bar or from its key', () => {
    const seen: string[] = [];
    const stop = onAction((action) => seen.push(action));
    const { editor, bar } = setup('<p>one two</p>');
    select(editor, 'two');
    named(bar, 'Italic').click();
    press(editor.view.dom, 'b', { ctrlKey: true });
    stop();
    expect(seen).toEqual(['format-bar-used', 'format-key-used']);
  });

  it('offers Ask AI first, by button or Ctrl+Shift+J, while it can be asked', () => {
    const seen: string[] = [];
    const stop = onAction((action) => seen.push(action));
    const open = vi.fn();
    let online = true;
    const { editor, bar } = setup('<p>one two</p>', [], {
      open,
      available: () => online,
    });
    select(editor, 'two');
    const ask = named(bar, 'Ask AI');
    expect(bar.querySelector('button')).toBe(ask);
    expect(ask.title).toBe(
      'Ask AI to rewrite the selected text (Ctrl+Shift+J)',
    );
    expect(ask.getAttribute('aria-keyshortcuts')).toBe('Control+Shift+J');
    ask.click();
    expect(open).toHaveBeenLastCalledWith(editor);
    expect(bar.hidden).toBe(true);
    select(editor, 'one');
    press(editor.view.dom, 'J', {
      ctrlKey: true,
      shiftKey: true,
      code: 'KeyJ',
    });
    expect(open).toHaveBeenCalledTimes(2);
    online = false;
    select(editor, 'two');
    expect(named(bar, 'Ask AI').hidden).toBe(true);
    press(editor.view.dom, 'J', {
      ctrlKey: true,
      shiftKey: true,
      code: 'KeyJ',
    });
    expect(open).toHaveBeenCalledTimes(2);
    stop();
    expect(seen).toEqual(['ask-ai-bar-used', 'ask-ai-key-used']);
  });
});
