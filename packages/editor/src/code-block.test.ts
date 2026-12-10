// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { exitOnFence } from './code-block.ts';
import { createPageEditor, type Editor } from './index.ts';

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function setup(): Editor {
  const element = document.createElement('div');
  document.body.append(element);
  const editor = createPageEditor({ element, doc: new Y.Doc() });
  editors.push(editor);
  return editor;
}

/** Sends Enter to the editor the way a key press would. */
function pressEnter(editor: Editor): void {
  editor.view.someProp('handleKeyDown', (handle) =>
    handle(editor.view, new KeyboardEvent('keydown', { key: 'Enter' })),
  );
}

describe('a closing ``` in a code block', () => {
  function codeBlock(editor: Editor, text: string): void {
    editor.commands.setContent({
      type: 'doc',
      content: [{ type: 'codeBlock', content: [{ type: 'text', text }] }],
    });
    editor.commands.setTextSelection(1 + text.length);
  }

  it('ends the block on Enter and leaves the cursor in a paragraph below', () => {
    const editor = setup();
    codeBlock(editor, 'let x = 1;\n```');
    pressEnter(editor);
    expect(editor.getJSON().content).toEqual([
      {
        type: 'codeBlock',
        attrs: { language: null },
        content: [{ type: 'text', text: 'let x = 1;' }],
      },
      // The page's empty last line takes the cursor; no second one is made.
      { type: 'paragraph' },
    ]);
    expect(editor.state.selection.from).toBe(13);
  });

  it('puts a new paragraph between the block and text below it', () => {
    const editor = setup();
    editor.commands.setContent({
      type: 'doc',
      content: [
        { type: 'codeBlock', content: [{ type: 'text', text: 'a\n```' }] },
        { type: 'paragraph', content: [{ type: 'text', text: 'Below' }] },
      ],
    });
    editor.commands.setTextSelection(6);
    pressEnter(editor);
    const blocks = editor.getJSON().content;
    expect(blocks.map((block) => block.type)).toEqual([
      'codeBlock',
      'paragraph',
      'paragraph',
    ]);
    expect(blocks[1]!.content).toBeUndefined();
    expect(editor.state.selection.$from.parent.textContent).toBe('');
    expect(editor.state.selection.from).toBe(4);
  });

  it('takes spaces around the fence, and a block that is only a fence', () => {
    const editor = setup();
    codeBlock(editor, '  ```  ');
    pressEnter(editor);
    const [block, after] = editor.getJSON().content;
    expect(block!.type).toBe('codeBlock');
    expect(block!.content).toBeUndefined();
    expect(after!.type).toBe('paragraph');
  });

  it('is a plain new line anywhere else', () => {
    const editor = setup();
    codeBlock(editor, '```\nlet x = 1;');
    pressEnter(editor);
    expect(editor.getJSON().content).toHaveLength(2);
    expect(editor.state.doc.firstChild?.textContent).toBe('```\nlet x = 1;\n');
    // A fence in the middle of a line, or before the cursor's end, stays.
    codeBlock(editor, 'echo ```');
    pressEnter(editor);
    expect(editor.state.doc.firstChild?.textContent).toBe('echo ```\n');
    codeBlock(editor, '```\nmore');
    editor.commands.setTextSelection(4);
    pressEnter(editor);
    expect(editor.state.doc.firstChild?.textContent).toBe('```\n\nmore');
  });

  it('ends a block inside a quote, staying in the quote', () => {
    const editor = setup();
    editor.commands.setContent({
      type: 'doc',
      content: [
        {
          type: 'blockquote',
          content: [
            { type: 'codeBlock', content: [{ type: 'text', text: 'a\n```' }] },
          ],
        },
      ],
    });
    editor.commands.setTextSelection(7);
    pressEnter(editor);
    const quote = editor.getJSON().content![0]!;
    expect(quote.content!.map((block) => block.type)).toEqual([
      'codeBlock',
      'paragraph',
    ]);
    expect(editor.state.selection.$from.parent.type.name).toBe('paragraph');
  });

  it('changes nothing in a page that cannot change', () => {
    const editor = setup();
    codeBlock(editor, 'x\n```');
    editor.setEditable(false);
    expect(exitOnFence(editor)).toBe(false);
    expect(editor.state.doc.firstChild?.textContent).toBe('x\n```');
  });

  it('comes back with one undo', () => {
    const editor = setup();
    codeBlock(editor, 'x\n```');
    pressEnter(editor);
    editor.commands.undo();
    expect(editor.state.doc.firstChild?.textContent).toBe('x\n```');
  });
});
