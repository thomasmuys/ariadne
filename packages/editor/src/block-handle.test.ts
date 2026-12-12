// @vitest-environment happy-dom
import { NodeSelection, TextSelection } from '@tiptap/pm/state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { yUndoPluginKey } from '@tiptap/y-tiptap';
import {
  createPageEditor,
  dragRange,
  moveBlock,
  moveRangeTr,
  type Editor,
} from './index.ts';

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

function setup(html: string) {
  const element = document.createElement('div');
  document.body.append(element);
  const doc = new Y.Doc();
  const editor = createPageEditor({ element, doc });
  editor.commands.setContent(html);
  // Undo should only take back what the test does from here.
  yUndoPluginKey.getState(editor.state)?.undoManager.stopCapturing();
  editors.push(editor);
  return { editor, element, doc };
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

  it('keeps the moved block itself in the shared document', () => {
    const { editor, doc } = setup('<p>a</p><p>b</p><p>c</p>');
    const fragment = doc.getXmlFragment('content');
    const b = fragment.get(1);
    cursorIn(editor, 'b');
    moveBlock(editor, -1);
    expect(texts(editor)).toEqual(['b', 'a', 'c']);
    expect(fragment.get(0)).toBe(b);
  });

  it('leaves a selected chip in its sentence', () => {
    const { editor } = setup('<p>a</p><p>b <strong>c</strong></p>');
    editor.commands.setContent({
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'a' }] },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'see ' },
            {
              type: 'taskMention',
              attrs: { taskId: '0b7c3a2e-8f6d-4c1a-9e5b-2d4f6a8c0e1f' },
            },
          ],
        },
      ],
    });
    editor.commands.setNodeSelection(8);
    expect((editor.state.selection as NodeSelection).node.type.name).toBe(
      'taskMention',
    );
    moveBlock(editor, -1);
    // The paragraph moved, chip and all.
    expect(editor.state.doc.firstChild?.textContent).toBe('see ');
    expect(editor.state.doc.firstChild?.childCount).toBe(2);
  });

  it('can be undone as one step, apart from typing just before', () => {
    const { editor } = setup('<p>a</p><p>b</p>');
    cursorIn(editor, 'b');
    editor.commands.insertContent('x');
    moveBlock(editor, -1);
    editor.commands.undo();
    expect(texts(editor)).toEqual(['a', 'bx']);
    editor.commands.undo();
    expect(texts(editor)).toEqual(['a', 'b']);
  });
});

describe('dragging blocks', () => {
  it('takes the section under a heading along', () => {
    const { editor } = setup(
      '<h2>A</h2><p>a1</p><h3>A.1</h3><p>a2</p><h2>B</h2><p>b</p>',
    );
    const { doc } = editor.state;
    const range = dragRange(doc, 0);
    expect(doc.textBetween(range.from, range.to, '|')).toBe('A|a1|A.1|a2');
    const para = dragRange(doc, 3);
    expect(doc.textBetween(para.from, para.to, '|')).toBe('a1');
  });

  it('drops at the nearest block boundary', () => {
    const { editor } = setup('<h2>A</h2><p>a</p><h2>B</h2><p>b</p>');
    const range = dragRange(editor.state.doc, 0);
    // Into the middle of "b": lands after it.
    const end = 11;
    editor.view.dispatch(moveRangeTr(editor.state, range, end)!);
    expect(texts(editor)).toEqual(['B', 'b', 'A', 'a']);
    // Onto itself: nothing to do.
    const again = dragRange(editor.state.doc, 0);
    expect(moveRangeTr(editor.state, again, 2)).toBeUndefined();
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

  /** The editor 100 to 500 px across, its first block 0 to 20 px down. */
  function placed(html: string) {
    const made = setup(html);
    const rect = (left: number, right: number, top: number, bottom: number) =>
      ({
        left,
        right,
        top,
        bottom,
        width: right - left,
        height: bottom - top,
        x: left,
        y: top,
      }) as DOMRect;
    made.element.getBoundingClientRect = () => rect(100, 500, 0, 200);
    made.editor.view.dom.getBoundingClientRect = () => rect(100, 500, 0, 200);
    made.editor.view.dom
      .querySelectorAll<HTMLElement>(':scope > *')
      .forEach((block, i) => {
        block.getBoundingClientRect = () => rect(100, 500, i * 30, i * 30 + 20);
      });
    const handle = made.element.querySelector<HTMLElement>('.block-handle')!;
    const frame = () => new Promise((done) => requestAnimationFrame(done));
    const move = async (target: EventTarget, x: number, y: number) => {
      target.dispatchEvent(
        new MouseEvent('mousemove', { bubbles: true, clientX: x, clientY: y }),
      );
      await frame();
    };
    const leave = (x: number, y: number) =>
      made.element.dispatchEvent(
        new MouseEvent('mouseleave', {
          clientX: x,
          clientY: y,
          relatedTarget: document.body,
        }),
      );
    return { ...made, handle, move, leave };
  }

  it('stays while the pointer crosses the strip between text and grip', async () => {
    const { editor, handle, move, leave } = placed('<p>one</p><p>two</p>');
    await move(editor.view.dom.firstElementChild!, 200, 10);
    expect(handle.hidden).toBe(false);
    // Left of the editor, short of the grip: the grip stays.
    leave(95, 10);
    await move(document.body, 95, 10);
    expect(handle.hidden).toBe(false);
    // Down the strip it follows the block at that height.
    const top = handle.style.top;
    await move(document.body, 90, 40);
    expect(handle.hidden).toBe(false);
    expect(handle.style.top).not.toBe(top);
    // On the grip, a click selects that block.
    await move(handle, 80, 40);
    const picked: string[] = [];
    editor.on('selectionUpdate', ({ editor: { state } }) => {
      if (state.selection instanceof NodeSelection) {
        picked.push(state.selection.node.textContent);
      }
    });
    handle.click();
    expect(picked).toEqual(['two']);
  });

  it('stops watching the strip when the editor goes', async () => {
    const { editor, move, leave } = placed('<p>one</p>');
    await move(editor.view.dom.firstElementChild!, 200, 10);
    const added = vi.spyOn(document, 'addEventListener');
    const removed = vi.spyOn(document, 'removeEventListener');
    leave(95, 10);
    const watching = added.mock.calls.filter(([type]) => type === 'mousemove');
    expect(watching).toHaveLength(1);
    editor.destroy();
    expect(removed.mock.calls).toContainEqual(watching[0]);
    added.mockRestore();
    removed.mockRestore();
  });

  it('goes once the pointer moves on past the strip', async () => {
    const { editor, handle, move, leave } = placed('<p>one</p>');
    await move(editor.view.dom.firstElementChild!, 200, 10);
    leave(95, 10);
    await move(document.body, 20, 10);
    expect(handle.hidden).toBe(true);
    // Out of the window from the strip, it goes too.
    await move(editor.view.dom.firstElementChild!, 200, 10);
    leave(95, 10);
    document.dispatchEvent(new MouseEvent('mouseout', { relatedTarget: null }));
    expect(handle.hidden).toBe(true);
    // Leaving any other way hides it at once.
    await move(editor.view.dom.firstElementChild!, 200, 10);
    leave(200, 250);
    expect(handle.hidden).toBe(true);
  });
});
