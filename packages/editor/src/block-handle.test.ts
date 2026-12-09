// @vitest-environment happy-dom
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { yUndoPluginKey } from '@tiptap/y-tiptap';
import { createPageEditor, moveBlock, type Editor } from './index.ts';

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

function setup(html: string) {
  const element = document.createElement('div');
  document.body.append(element);
  const editor = createPageEditor({ element, doc: new Y.Doc() });
  editor.commands.setContent(html);
  // Undo should only take back what the test does from here.
  yUndoPluginKey.getState(editor.state)?.undoManager.stopCapturing();
  editors.push(editor);
  return { editor, element };
}

/** Puts the cursor inside the first text that reads `text`. */
function cursorIn(editor: Editor, text: string): void {
  let at = -1;
  editor.state.doc.descendants((node, pos) => {
    if (at === -1 && node.isText && node.text?.includes(text)) {
      at = pos + node.text.indexOf(text) + 1;
    }
  });
  editor.commands.setTextSelection(at);
}

/** Each top-level block's text (list items joined by |), without the empty
 * line the editor keeps at the end. */
function texts(editor: Editor): string[] {
  const out: string[] = [];
  editor.state.doc.forEach((node) => {
    if (node.type.name === 'horizontalRule') return out.push('---');
    const parts: string[] = [];
    node.descendants((child) => {
      if (child.isTextblock) parts.push(child.textContent);
    });
    out.push(node.isTextblock ? node.textContent : parts.join('|'));
  });
  while (out.at(-1) === '') out.pop();
  return out;
}

describe('moving blocks', () => {
  it('moves the block the cursor is in, with the cursor', () => {
    const { editor } = setup('<h2>A</h2><p>a text</p><h2>B</h2><p>b text</p>');
    cursorIn(editor, 'b text');
    const offset = editor.state.selection.$from.parentOffset;
    expect(moveBlock(editor, -1)).toBe(true);
    expect(texts(editor)).toEqual(['A', 'a text', 'b text', 'B']);
    expect(editor.state.selection.$from.parent.textContent).toBe('b text');
    expect(editor.state.selection.$from.parentOffset).toBe(offset);
    moveBlock(editor, -1);
    moveBlock(editor, -1);
    moveBlock(editor, -1);
    expect(texts(editor)).toEqual(['b text', 'A', 'a text', 'B']);
    // At the top: nothing to do.
    expect(moveBlock(editor, -1)).toBe(false);
    expect(moveBlock(editor, 1)).toBe(true);
    expect(texts(editor)).toEqual(['A', 'b text', 'a text', 'B']);
  });

  it('moves every block a selection spans', () => {
    const { editor } = setup('<p>one</p><p>two</p><p>three</p><p>four</p>');
    let from = 0;
    let to = 0;
    editor.state.doc.forEach((node, pos) => {
      if (node.textContent === 'two') from = pos + 2;
      if (node.textContent === 'three') to = pos + 3;
    });
    editor.commands.setTextSelection({ from, to });
    moveBlock(editor, 1);
    expect(texts(editor)).toEqual(['one', 'four', 'two', 'three']);
    const { selection } = editor.state;
    expect(selection).toBeInstanceOf(TextSelection);
    expect(
      editor.state.doc.textBetween(selection.from, selection.to, '\n'),
    ).toBe('wo\nth');
  });

  it('moves a list item within its list, and the list at its ends', () => {
    const { editor } = setup(
      '<p>top</p><ul><li><p>x</p></li><li><p>y</p></li></ul><p>end</p>',
    );
    cursorIn(editor, 'y');
    moveBlock(editor, -1);
    expect(texts(editor)).toEqual(['top', 'y|x', 'end']);
    // y is first now: the whole list moves above "top".
    moveBlock(editor, -1);
    expect(texts(editor)).toEqual(['y|x', 'top', 'end']);
  });

  it('moves a selected image or divider', () => {
    const { editor } = setup('<p>a</p><hr><p>b</p>');
    editor.commands.setNodeSelection(3);
    expect(editor.state.selection).toBeInstanceOf(NodeSelection);
    moveBlock(editor, 1);
    expect(texts(editor)).toEqual(['a', 'b', '---']);
    expect(editor.state.selection).toBeInstanceOf(NodeSelection);
    expect((editor.state.selection as NodeSelection).node.type.name).toBe(
      'horizontalRule',
    );
  });

  it('runs on Alt+Shift+Up and Down', () => {
    const { editor } = setup('<p>a</p><p>b</p>');
    cursorIn(editor, 'b');
    const press = (key: string) =>
      editor.view.someProp('handleKeyDown', (f) =>
        f(
          editor.view,
          new KeyboardEvent('keydown', { key, altKey: true, shiftKey: true }),
        ),
      );
    expect(press('ArrowUp')).toBe(true);
    expect(texts(editor)).toEqual(['b', 'a']);
    expect(press('ArrowDown')).toBe(true);
    expect(texts(editor)).toEqual(['a', 'b']);
  });

  it('can be undone as one step', () => {
    const { editor } = setup('<p>a</p><p>b</p>');
    cursorIn(editor, 'b');
    moveBlock(editor, -1);
    editor.commands.undo();
    expect(texts(editor)).toEqual(['a', 'b']);
  });
});

describe('the block handle', () => {
  it('is added beside the editor and removed with it', () => {
    const { editor, element } = setup('<p>a</p>');
    const handle = element.querySelector('.block-handle');
    expect(handle).not.toBeNull();
    expect(handle?.getAttribute('draggable')).toBe('true');
    editor.destroy();
    expect(element.querySelector('.block-handle')).toBeNull();
  });
});
