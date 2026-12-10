// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  applyLink,
  blockKind,
  canTurnInto,
  createPageEditor,
  linkHref,
  removeLink,
  selectedLink,
  toggleFormat,
  turnInto,
  type Editor,
} from './index.ts';

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

function setup(html: string): Editor {
  const element = document.createElement('div');
  document.body.append(element);
  const editor = createPageEditor({ element, doc: new Y.Doc() });
  editor.commands.setContent(html);
  editors.push(editor);
  return editor;
}

/** The page's HTML without the empty line the editor keeps at the end. */
function html(editor: Editor): string {
  return editor.getHTML().replace(/(?:<p><\/p>)+$/, '');
}

/** Selects the first `text` in the document. */
function select(editor: Editor, text: string): void {
  let found: { from: number; to: number } | undefined;
  editor.state.doc.descendants((node, pos) => {
    if (found || !node.isText) return;
    const at = node.text?.indexOf(text) ?? -1;
    if (at >= 0) found = { from: pos + at, to: pos + at + text.length };
  });
  if (!found) throw new Error(`no "${text}" in the page`);
  editor.commands.setTextSelection(found);
}

describe('toggleFormat', () => {
  it('turns each mark on and off over the selection', () => {
    const editor = setup('<p>one two</p>');
    select(editor, 'two');
    for (const mark of ['bold', 'italic', 'strike', 'highlight'] as const) {
      toggleFormat(editor, mark);
      expect(editor.isActive(mark)).toBe(true);
    }
    expect(html(editor)).toBe(
      '<p>one <strong><em><s><mark>two</mark></s></em></strong></p>',
    );
    toggleFormat(editor, 'bold');
    expect(editor.isActive('bold')).toBe(false);
  });

  it('makes inline code', () => {
    const editor = setup('<p>run npm test now</p>');
    select(editor, 'npm test');
    toggleFormat(editor, 'code');
    expect(html(editor)).toBe('<p>run <code>npm test</code> now</p>');
  });
});

describe('links', () => {
  it('makes the selected word a link', () => {
    const editor = setup('<p>see the docs today</p>');
    select(editor, 'docs');
    expect(applyLink(editor, 'https://example.com/docs')).toBe(true);
    expect(html(editor)).toContain(
      '<a target="_blank" rel="noopener noreferrer nofollow" href="https://example.com/docs">docs</a>',
    );
    expect(selectedLink(editor)).toBe('https://example.com/docs');
  });

  it('changes and removes the link the cursor is in', () => {
    const editor = setup('<p>see <a href="https://a.example">the docs</a></p>');
    select(editor, 'docs');
    editor.commands.setTextSelection(editor.state.selection.from + 1);
    expect(applyLink(editor, 'https://b.example')).toBe(true);
    select(editor, 'the');
    expect(selectedLink(editor)).toBe('https://b.example');
    editor.commands.setTextSelection(editor.state.selection.from + 1);
    expect(removeLink(editor)).toBe(true);
    expect(html(editor)).toBe('<p>see the docs</p>');
  });

  it('needs text for a new link', () => {
    const editor = setup('<p>plain</p>');
    editor.commands.setTextSelection(3);
    expect(applyLink(editor, 'https://example.com')).toBe(false);
    expect(html(editor)).toBe('<p>plain</p>');
  });
});

describe('linkHref', () => {
  it.each([
    ['https://example.com/a?b=1', 'https://example.com/a?b=1'],
    ['  example.com  ', 'https://example.com'],
    ['example.com:8080/x', 'https://example.com:8080/x'],
    ['http://localhost:3000', 'http://localhost:3000'],
    ['ada@example.org', 'mailto:ada@example.org'],
    ['mailto:ada@example.org', 'mailto:ada@example.org'],
  ])('reads %s as %s', (typed, href) => {
    expect(linkHref(typed)).toBe(href);
  });

  it.each([
    '',
    'javascript:alert(1)',
    'file:///etc/passwd',
    'two words',
    'https://',
    'notes',
    `https://example.com/${'a'.repeat(2000)}`,
  ])('refuses %j', (typed) => {
    expect(linkHref(typed)).toBeUndefined();
  });
});

describe('turnInto', () => {
  it('names the block the selection is in', () => {
    const editor = setup(
      '<h2>Title</h2><ul><li><p>item</p></li></ul><blockquote><p>said</p></blockquote><pre><code>x</code></pre>',
    );
    select(editor, 'Title');
    expect(blockKind(editor)).toBe('heading2');
    select(editor, 'item');
    expect(blockKind(editor)).toBe('bulletList');
    select(editor, 'said');
    expect(blockKind(editor)).toBe('quote');
    select(editor, 'x');
    expect(blockKind(editor)).toBeUndefined();
  });

  it('turns text into a heading and back', () => {
    const editor = setup('<p>Plan</p>');
    select(editor, 'Plan');
    expect(turnInto(editor, 'heading1')).toBe(true);
    expect(html(editor)).toBe('<h1>Plan</h1>');
    expect(turnInto(editor, 'text')).toBe(true);
    expect(html(editor)).toBe('<p>Plan</p>');
  });

  it('takes a list item out of its list as text or a heading', () => {
    const editor = setup('<ul><li><p>one</p></li><li><p>two</p></li></ul>');
    select(editor, 'two');
    expect(turnInto(editor, 'heading2')).toBe(true);
    expect(html(editor)).toBe('<ul><li><p>one</p></li></ul><h2>two</h2>');
  });

  it('turns a heading into a list item, and one list into another', () => {
    const editor = setup('<h3>Buy milk</h3>');
    select(editor, 'milk');
    expect(turnInto(editor, 'bulletList')).toBe(true);
    expect(html(editor)).toBe('<ul><li><p>Buy milk</p></li></ul>');
    expect(turnInto(editor, 'orderedList')).toBe(true);
    expect(html(editor)).toBe('<ol><li><p>Buy milk</p></li></ol>');
    expect(turnInto(editor, 'todoList')).toBe(true);
    expect(blockKind(editor)).toBe('todoList');
    expect(html(editor)).toContain('Buy milk');
    expect(html(editor)).not.toContain('<ol>');
  });

  it('takes a list inside a to-do item all the way out', () => {
    const editor = setup(
      '<ul data-type="taskList"><li data-type="taskItem" data-checked="false"><p>plan</p><ul><li><p>step</p></li></ul></li></ul>',
    );
    select(editor, 'step');
    expect(turnInto(editor, 'text')).toBe(true);
    expect(blockKind(editor)).toBe('text');
    expect(editor.state.selection.$from.depth).toBe(1);
  });

  it('quotes text and takes it out of the quote again', () => {
    const editor = setup('<p>Wise words</p>');
    select(editor, 'Wise');
    expect(turnInto(editor, 'quote')).toBe(true);
    expect(html(editor)).toBe('<blockquote><p>Wise words</p></blockquote>');
    expect(turnInto(editor, 'text')).toBe(true);
    expect(html(editor)).toBe('<p>Wise words</p>');
  });

  it('keeps table cells as text', () => {
    const editor = setup(
      '<table><tbody><tr><td><p>cell</p></td></tr></tbody></table>',
    );
    select(editor, 'cell');
    expect(canTurnInto(editor, 'heading1')).toBe(false);
    expect(turnInto(editor, 'heading1')).toBe(false);
    expect(canTurnInto(editor, 'text')).toBe(true);
    expect(html(editor)).toContain('<p>cell</p>');
  });
});
