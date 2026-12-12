// @vitest-environment happy-dom
import type { Node as PMNode } from '@tiptap/pm/model';
import { NodeSelection } from '@tiptap/pm/state';
import { yUndoPluginKey } from '@tiptap/y-tiptap';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { GRIP_GUTTER } from './block-handle.ts';
import { moveSidewaysTr, placeBesideTr } from './column-moves.ts';
import { resizedShares, rowShares } from './columns.ts';
import {
  blockAt,
  createPageEditor,
  dragRange,
  moveBlock,
  moveRangeTr,
  slashCommands,
  type Editor,
} from './index.ts';
import { applyBlockCommand } from './slash-menu.ts';

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

function setup(html: string, doc = new Y.Doc()) {
  const element = document.createElement('div');
  document.body.append(element);
  const editor = createPageEditor({ element, doc });
  if (html) editor.commands.setContent(html);
  yUndoPluginKey.getState(editor.state)?.undoManager.stopCapturing();
  editors.push(editor);
  return { editor, element, doc };
}

const columns = (...cols: string[]) =>
  `<div data-type="columns">${cols
    .map((col) => `<div data-type="column">${col}</div>`)
    .join('')}</div>`;

/**
 * The page as text: a top-level block is its text, a row of columns is
 * `[a | b]` with each column's blocks joined by `,`. The empty last line
 * is left out.
 */
function layout(editor: Editor): string[] {
  const out: string[] = [];
  editor.state.doc.forEach((node) => {
    if (node.type.name !== 'columnList') return out.push(node.textContent);
    const cols: string[] = [];
    node.forEach((column) => {
      const blocks: string[] = [];
      column.forEach((block) => blocks.push(block.textContent));
      cols.push(blocks.join(','));
    });
    out.push(`[${cols.join(' | ')}]`);
  });
  while (out.at(-1) === '') out.pop();
  return out;
}

/** Where the block whose text is `text` starts. */
function blockPos(editor: Editor, text: string): number {
  let found = -1;
  editor.state.doc.descendants((node, pos) => {
    if (found === -1 && node.isTextblock && node.textContent === text) {
      found = pos;
    }
    return found === -1;
  });
  if (found === -1) throw new Error(`no block ${text}`);
  return found;
}

function range(editor: Editor, text: string) {
  const from = blockPos(editor, text);
  return { from, to: from + editor.state.doc.nodeAt(from)!.nodeSize };
}

/** Puts the cursor `offset` characters into the block that reads `text`. */
function cursorIn(editor: Editor, text: string, offset = 1): void {
  editor.commands.setTextSelection(blockPos(editor, text) + 1 + offset);
}

function cursorText(editor: Editor): { text: string; offset: number } {
  const { $from } = editor.state.selection;
  return { text: $from.parent.textContent, offset: $from.parentOffset };
}

/** A key press as the editor gets it from the keyboard. */
function press(
  editor: Editor,
  key: string,
  modifiers: { altKey?: boolean; shiftKey?: boolean } = {},
): void {
  editor.view.dom.dispatchEvent(
    new KeyboardEvent('keydown', {
      key,
      bubbles: true,
      cancelable: true,
      ...modifiers,
    }),
  );
}

function undo(editor: Editor): void {
  const manager = yUndoPluginKey.getState(editor.state)?.undoManager;
  manager?.stopCapturing();
  manager?.undo();
}

describe('/columns', () => {
  it('offers column commands only on top-level lines as the cursor moves', () => {
    const { editor } = setup(
      '<ul><li><p>item</p></li></ul>' +
        columns('<p>a</p>', '<p>b</p>') +
        '<p>end</p>',
    );
    for (const text of ['item', 'end', 'a', 'end']) {
      cursorIn(editor, text);
      const ids = slashCommands(editor).map((command) => command.id);
      expect(ids).toContain('text');
      expect(ids.includes('columns2')).toBe(text === 'end');
      expect(ids.includes('columns3')).toBe(text === 'end');
    }
  });

  it('makes 2 or 3 columns from the line, with the cursor in the first', () => {
    const { editor } = setup('<p>/2col</p>');
    editor.commands.setTextSelection(6);
    const range = { from: 1, to: 6 };
    expect(applyBlockCommand(editor, range, 'columns2')).toBe(true);
    expect(layout(editor)).toEqual(['[ | ]']);
    expect(editor.state.selection.$from.node(2).type.name).toBe('column');
    // A line below the columns to go on writing.
    expect(editor.state.doc.lastChild?.type.name).toBe('paragraph');

    const three = setup('<p>Intro /3</p><p>after</p>').editor;
    three.commands.setTextSelection(9);
    expect(applyBlockCommand(three, { from: 7, to: 9 }, 'columns3')).toBe(true);
    expect(layout(three)).toEqual(['[Intro  |  | ]', 'after']);
    expect(cursorText(three)).toEqual({ text: 'Intro ', offset: 6 });
  });

  it('leaves the typed text in a column, since columns do not nest', () => {
    const { editor } = setup(columns('<p>/2</p>', '<p>b</p>'));
    const from = blockPos(editor, '/2') + 1;
    expect(applyBlockCommand(editor, { from, to: from + 2 }, 'columns2')).toBe(
      false,
    );
    expect(layout(editor)).toEqual(['[/2 | b]']);
  });

  it('reads columns pasted or loaded as HTML, widths included', () => {
    const { editor } = setup(
      '<div data-type="columns"><div data-type="column" data-width="0.3"><p>a</p></div><div data-type="column" data-width="0.7"><p>b</p></div></div>',
    );
    const list = editor.state.doc.firstChild!;
    expect(list.type.name).toBe('columnList');
    expect(rowShares(list)).toEqual([0.3, 0.7]);
  });
});

describe('dropping a block beside another', () => {
  it('makes columns from two top-level blocks, on either side', () => {
    const { editor } = setup('<p>a</p><p>b</p><p>c</p>');
    const tr = placeBesideTr(editor.state, range(editor, 'c'), {
      pos: blockPos(editor, 'a'),
      side: 'right',
    });
    editor.view.dispatch(tr!);
    expect(layout(editor)).toEqual(['[a | c]', 'b']);
    // The moved block is selected.
    expect(editor.state.selection).toBeInstanceOf(NodeSelection);
    expect((editor.state.selection as NodeSelection).node.textContent).toBe(
      'c',
    );

    const left = setup('<p>a</p><p>b</p>').editor;
    left.view.dispatch(
      placeBesideTr(left.state, range(left, 'a'), {
        pos: blockPos(left, 'b'),
        side: 'left',
      })!,
    );
    expect(layout(left)).toEqual(['[a | b]']);
  });

  it('adds a column beside a block in a row, up to five', () => {
    const { editor } = setup(`${columns('<p>a</p>', '<p>b</p>')}<p>c</p>`);
    editor.view.dispatch(
      placeBesideTr(editor.state, range(editor, 'c'), {
        pos: blockPos(editor, 'a'),
        side: 'right',
      })!,
    );
    expect(layout(editor)).toEqual(['[a | c | b]']);

    const full = setup(
      `${columns('<p>1</p>', '<p>2</p>', '<p>3</p>', '<p>4</p>', '<p>5</p>')}<p>6</p>`,
    ).editor;
    expect(
      placeBesideTr(full.state, range(full, '6'), {
        pos: blockPos(full, '1'),
        side: 'right',
      }),
    ).toBeUndefined();
  });

  it('refuses a drop beside itself, or columns inside columns', () => {
    const { editor } = setup(`<p>a</p>${columns('<p>b</p>', '<p>c</p>')}`);
    expect(
      placeBesideTr(editor.state, range(editor, 'a'), {
        pos: blockPos(editor, 'a'),
        side: 'right',
      }),
    ).toBeUndefined();
    const listSize = editor.state.doc.child(1).nodeSize;
    const listFrom = editor.state.doc.child(0).nodeSize;
    expect(
      placeBesideTr(
        editor.state,
        { from: listFrom, to: listFrom + listSize },
        { pos: blockPos(editor, 'a'), side: 'right' },
      ),
    ).toBeUndefined();
  });

  it('turns the row back into blocks when its last-but-one column empties, and undo brings the layout back', () => {
    const { editor } = setup(`${columns('<p>a</p>', '<p>b</p>')}<p>c</p>`);
    // Drag b out, below c.
    const tr = moveRangeTr(
      editor.state,
      range(editor, 'b'),
      editor.state.doc.content.size,
    );
    editor.view.dispatch(tr!);
    expect(layout(editor)).toEqual(['a', 'c', 'b']);
    expect(editor.state.doc.firstChild?.type.name).toBe('paragraph');
    undo(editor);
    expect(layout(editor)).toEqual(['[a | b]', 'c']);
  });

  it('moves blocks into a column between its blocks', () => {
    const { editor } = setup(
      `${columns('<p>a1</p><p>a2</p>', '<p>b</p>')}<p>c</p>`,
    );
    // Dropped inside a2: lands at the nearest edge between a1 and a2.
    const tr = moveRangeTr(
      editor.state,
      range(editor, 'c'),
      blockPos(editor, 'a2') + 1,
    );
    editor.view.dispatch(tr!);
    expect(layout(editor)).toEqual(['[a1,c,a2 | b]']);
  });

  it('drags a heading with its section within a column', () => {
    const { editor } = setup(
      columns('<h2>H</h2><p>under</p><h2>Next</h2>', '<p>b</p>'),
    );
    const from = blockPos(editor, 'H');
    const dragged = dragRange(editor.state.doc, from);
    expect(
      editor.state.doc.slice(dragged.from, dragged.to).content.childCount,
    ).toBe(2);
  });
});

describe('keys', () => {
  it('Alt+Shift+Right moves the block to the next column at the same height, with the cursor', () => {
    const { editor } = setup(
      columns('<p>a1</p><p>a2</p>', '<p>b1</p><p>b2</p>'),
    );
    cursorIn(editor, 'a2', 1);
    editor.view.dispatch(moveSidewaysTr(editor.state, 1)!);
    expect(layout(editor)).toEqual(['[a1 | b1,a2,b2]']);
    expect(cursorText(editor)).toEqual({ text: 'a2', offset: 1 });
    // Back again.
    editor.view.dispatch(moveSidewaysTr(editor.state, -1)!);
    expect(layout(editor)).toEqual(['[a1,a2 | b1,b2]']);
  });

  it('leaves Alt+Shift+Right to the text when text is selected', () => {
    const { editor } = setup(columns('<p>a1</p>', '<p>b1</p>'));
    const from = blockPos(editor, 'a1') + 1;
    editor.commands.setTextSelection({ from, to: from + 2 });
    press(editor, 'ArrowRight', { altKey: true, shiftKey: true });
    expect(layout(editor)).toEqual(['[a1 | b1]']);
    // With a cursor, the block moves (and its emptied column goes).
    editor.commands.setTextSelection(from);
    press(editor, 'ArrowRight', { altKey: true, shiftKey: true });
    expect(layout(editor)).toEqual(['a1', 'b1']);
  });

  it('at the edge, moves the block into a new column there', () => {
    const { editor } = setup(columns('<p>a1</p><p>a2</p>', '<p>b</p>'));
    cursorIn(editor, 'a1');
    editor.view.dispatch(moveSidewaysTr(editor.state, -1)!);
    expect(layout(editor)).toEqual(['[a1 | a2 | b]']);
    // Alone in its column at the edge: nothing to do.
    expect(moveSidewaysTr(editor.state, -1)).toBeUndefined();
  });

  it('puts a top-level block beside the block above', () => {
    const { editor } = setup('<p>a</p><p>b</p>');
    cursorIn(editor, 'b', 0);
    editor.view.dispatch(moveSidewaysTr(editor.state, 1)!);
    expect(layout(editor)).toEqual(['[a | b]']);
    expect(cursorText(editor)).toEqual({ text: 'b', offset: 0 });

    const more = setup(`${columns('<p>a</p>', '<p>b</p>')}<p>c</p>`).editor;
    cursorIn(more, 'c', 0);
    more.view.dispatch(moveSidewaysTr(more.state, -1)!);
    expect(layout(more)).toEqual(['[c | a | b]']);
  });

  it('Alt+Shift+Up and Down move a block within its column, then out of the columns', () => {
    const { editor } = setup(
      `<p>top</p>${columns('<p>a1</p><p>a2</p>', '<p>b</p>')}`,
    );
    cursorIn(editor, 'a2');
    expect(moveBlock(editor, -1)).toBe(true);
    expect(layout(editor)).toEqual(['top', '[a2,a1 | b]']);
    expect(moveBlock(editor, -1)).toBe(true);
    expect(layout(editor)).toEqual(['top', 'a2', '[a1 | b]']);
    expect(cursorText(editor).text).toBe('a2');
  });

  it('Backspace in an empty column removes it; the last one left becomes blocks', () => {
    const { editor } = setup(columns('<p>a</p>', '<p></p>', '<p></p>'));
    const empty = editor.state.doc.firstChild!.child(1);
    expect(empty.textContent).toBe('');
    let pos = 0;
    editor.state.doc.firstChild!.forEach((_c, offset, i) => {
      if (i === 1) pos = 1 + offset + 2;
    });
    editor.commands.setTextSelection(pos);
    press(editor, 'Backspace');
    expect(layout(editor)).toEqual(['[a | ]']);
    editor.commands.setTextSelection(editor.state.doc.firstChild!.nodeSize - 3);
    press(editor, 'Backspace');
    expect(layout(editor)).toEqual(['a']);
    expect(cursorText(editor)).toEqual({ text: 'a', offset: 1 });
    undo(editor);
    expect(layout(editor)).toEqual(['[a | ]']);
  });
});

describe('widths', () => {
  it('splits evenly until set, and resizes only the two columns by the edge', () => {
    const { editor } = setup(columns('<p>a</p>', '<p>b</p>', '<p>c</p>'));
    const list = (): PMNode => editor.state.doc.firstChild!;
    expect(rowShares(list())).toEqual([1 / 3, 1 / 3, 1 / 3]);
    const next = resizedShares([0.25, 0.25, 0.5], 0, 0.01);
    expect(next).toEqual([0.1, 0.4, 0.5]);
  });

  it('stores widths from the handle keys and clears them when a column comes or goes', () => {
    const { editor, element } = setup(
      `${columns('<p>a</p>', '<p>b</p>')}<p>c</p>`,
    );
    const handle = element.querySelector<HTMLElement>('.column-resize')!;
    handle.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
    );
    expect(rowShares(editor.state.doc.firstChild!)).toEqual([0.55, 0.45]);
    expect(handle.getAttribute('aria-valuenow')).toBe('55');
    undo(editor);
    expect(rowShares(editor.state.doc.firstChild!)).toEqual([0.5, 0.5]);
    handle.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }),
    );
    expect(rowShares(editor.state.doc.firstChild!)).toEqual([0.45, 0.55]);
    editor.view.dispatch(
      placeBesideTr(editor.state, range(editor, 'c'), {
        pos: blockPos(editor, 'b'),
        side: 'right',
      })!,
    );
    expect(rowShares(editor.state.doc.firstChild!)).toEqual([
      1 / 3,
      1 / 3,
      1 / 3,
    ]);
  });
});

describe('other windows', () => {
  /** Two windows on one page; their changes meet only on `sync()`. */
  function twoWindows(html: string) {
    const one = new Y.Doc();
    const two = new Y.Doc();
    const a = setup(html, one).editor;
    Y.applyUpdate(two, Y.encodeStateAsUpdate(one));
    const b = setup('', two).editor;
    const sync = () => {
      const fromOne = Y.encodeStateAsUpdate(one, Y.encodeStateVector(two));
      const fromTwo = Y.encodeStateAsUpdate(two, Y.encodeStateVector(one));
      Y.applyUpdate(two, fromOne, 'one');
      Y.applyUpdate(one, fromTwo, 'two');
    };
    return { a, b, sync };
  }

  /** Puts the cursor in the empty paragraph of column `index`. */
  function inColumn(editor: Editor, index: number): void {
    let pos = 0;
    editor.state.doc.forEach((node, at) => {
      if (node.type.name !== 'columnList') return;
      node.forEach((_column, offset, i) => {
        if (i === index) pos = at + 1 + offset + 2;
      });
    });
    editor.commands.setTextSelection(pos);
  }

  it('leaves a row others emptied alone, so its blocks are never doubled', () => {
    const { a, b, sync } = twoWindows(
      `<p>top</p>${columns('<p>kept</p>', '<p></p>', '<p></p>')}`,
    );
    expect(layout(b)).toEqual(['top', '[kept |  | ]']);
    // Each window removes a different empty column at the same time.
    inColumn(a, 1);
    press(a, 'Backspace');
    inColumn(b, 2);
    press(b, 'Backspace');
    expect(layout(a)).toEqual(['top', '[kept | ]']);
    sync();
    // Both now hold a row of one column, which neither tidies on arrival...
    expect(layout(a)).toEqual(['top', '[kept]']);
    expect(layout(b)).toEqual(['top', '[kept]']);
    // ...nor on an edit elsewhere in the page.
    a.commands.insertContentAt(4, '!');
    b.commands.insertContentAt(4, '?');
    sync();
    expect(layout(a).join(' ').match(/kept/g)).toHaveLength(1);
    expect(layout(b)).toEqual(layout(a));
  });
});

describe('the grip', () => {
  function positionColumns(
    element: HTMLElement,
    row: DOMRect,
    bounds: (i: number) => DOMRect,
  ) {
    const list = element.querySelector<HTMLElement>('.column-list')!;
    list.getBoundingClientRect = () => row;
    list.querySelectorAll<HTMLElement>('.column').forEach((col, i) => {
      col.getBoundingClientRect = () => bounds(i);
      col.querySelector('p')!.getBoundingClientRect = col.getBoundingClientRect;
    });
  }

  it('explains a sixth column at the drop without moving the block into the row', async () => {
    const { editor, element } = setup(
      columns('<p>a</p>', '<p>b</p>', '<p>c</p>', '<p>d</p>', '<p>e</p>') +
        '<p>outside</p>',
    );
    const { view } = editor;
    positionColumns(
      element,
      new DOMRect(0, 0, 500, 20),
      (i) => new DOMRect(i * 100, 0, 100, 20),
    );
    element.querySelector<HTMLElement>(
      '.ProseMirror > p',
    )!.getBoundingClientRect = () => new DOMRect(0, 40, 500, 20);
    element.dispatchEvent(
      new MouseEvent('mousemove', { clientX: 50, clientY: 50 }),
    );
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const grip = element.querySelector<HTMLElement>('.block-handle')!;
    expect(grip.hidden).toBe(false);
    const dataTransfer = new DataTransfer();
    dataTransfer.setDragImage = () => {};
    grip.dispatchEvent(Object.assign(new Event('dragstart'), { dataTransfer }));
    const slice = view.dragging!.slice;
    view.posAtCoords = () => ({ pos: 4, inside: 2, affinity: 0 });
    const drop = Object.assign(new DragEvent('drop', { cancelable: true }), {
      clientX: 95,
      clientY: 10,
    });
    view.someProp('handleDrop', (handler) => handler(view, drop, slice, false));
    grip.dispatchEvent(new Event('dragend'));
    expect(element.querySelector('[role="status"]')?.textContent).toBe(
      'A row holds up to five columns',
    );
    expect(layout(editor)).toEqual(['[a | b | c | d | e]', 'outside']);
  });

  it('targets the column at the drop height when a narrow page stacks the row', () => {
    const { editor, element } = setup(columns('<p>a</p>', '<p>b</p>'));
    positionColumns(
      element,
      new DOMRect(0, 0, 400, 60),
      (i) => new DOMRect(0, i * 40, 400, 20),
    );
    expect(blockAt(editor.view, 395, 50)?.pos).toBe(blockPos(editor, 'b'));
  });

  it('finds blocks inside columns by where the pointer is', () => {
    const { editor, element } = setup(columns('<p>a</p>', '<p>b</p>'));
    const view = editor.view;
    positionColumns(
      element,
      new DOMRect(0, 0, 400, 20),
      (i) => new DOMRect(i * 210, 0, 190, 20),
    );
    expect(
      view.state.doc.nodeAt(blockAt(view, 300, 10)!.pos)?.textContent,
    ).toBe('b');
    expect(view.state.doc.nodeAt(blockAt(view, 20, 10)!.pos)?.textContent).toBe(
      'a',
    );
    // The second column's grip (24 to 6 px left of it) is nearer the first
    // column, but with the grip's strip counted it finds the second.
    expect(
      view.state.doc.nodeAt(blockAt(view, 195, 10, GRIP_GUTTER)!.pos)
        ?.textContent,
    ).toBe('b');
  });
});
