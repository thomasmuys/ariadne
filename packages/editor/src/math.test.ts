// @vitest-environment happy-dom
import { MAX_MATH_LENGTH } from '@ariadne/contracts';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  createPageEditor,
  insertInlineMath,
  matchSlashCommands,
  runSlashCommand,
  slashCommands,
  type Editor,
  type SuggestQuery,
} from './index.ts';
import { drawMath } from './math-render.ts';

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function setup(content?: string) {
  const queries: (SuggestQuery | undefined)[] = [];
  const element = document.createElement('div');
  document.body.append(element);
  const editor = createPageEditor({
    element,
    doc: new Y.Doc(),
    slashMenu: { onQuery: (q) => queries.push(q), onKey: () => false },
  });
  editors.push(editor);
  if (content) editor.commands.setContent(content);
  return { editor, element, queries };
}

function type(editor: Editor, text: string): void {
  for (const char of text) {
    const { from, to } = editor.state.selection;
    const view = editor.view;
    const handled = view.someProp('handleTextInput', (f) =>
      f(view, from, to, char, () => view.state.tr.insertText(char, from, to)),
    );
    if (!handled) view.dispatch(view.state.tr.insertText(char, from, to));
  }
}

function slash(
  editor: Editor,
  queries: (SuggestQuery | undefined)[],
  query: string,
) {
  type(editor, `/${query}`);
  const open = queries.at(-1);
  if (!open) throw new Error('menu did not open');
  const [first] = matchSlashCommands(slashCommands(editor), open.query);
  if (!first) throw new Error(`nothing matches ${query}`);
  return { ran: runSlashCommand(editor, open.range, first.id), first };
}

/** The equations in the page, as `kind:latex`. */
function equations(editor: Editor): string[] {
  const found: string[] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'mathBlock' || node.type.name === 'mathInline') {
      found.push(`${node.type.name}:${String(node.attrs.latex)}`);
    }
  });
  return found;
}

/** The field that edits an equation's TeX, if one is open. */
const field = (element: HTMLElement) =>
  element.querySelector<HTMLTextAreaElement>('.math-source textarea');

function key(target: Element, name: string, more: KeyboardEventInit = {}) {
  target.dispatchEvent(
    new KeyboardEvent('keydown', {
      key: name,
      bubbles: true,
      cancelable: true,
      ...more,
    }),
  );
}

function typeInField(input: HTMLTextAreaElement, value: string): void {
  input.value = value;
  input.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('equations in a line', () => {
  it('$x$ becomes an equation, drawn by KaTeX', () => {
    const { editor, element } = setup('<p></p>');
    editor.commands.focus('end');
    type(editor, 'Area is $\\pi r^2$');
    expect(equations(editor)).toEqual(['mathInline:\\pi r^2']);
    expect(element.querySelector('.math-inline .katex')).not.toBeNull();
    // Typing goes on after it.
    type(editor, ' here');
    expect(editor.state.doc.textContent).toBe('Area is  here');
  });

  it('leaves prices and spaced dollars alone', () => {
    const { editor } = setup('<p></p>');
    editor.commands.focus('end');
    type(editor, 'costs $5 and $10, or $ 3 $');
    expect(equations(editor)).toEqual([]);
  });

  it('Backspace right after turns it back into text', () => {
    const { editor } = setup('<p></p>');
    editor.commands.focus('end');
    type(editor, 'from $5-$');
    expect(equations(editor)).toEqual(['mathInline:5-']);
    // What Backspace runs first.
    editor.commands.undoInputRule();
    expect(equations(editor)).toEqual([]);
    expect(editor.state.doc.textContent).toBe('from $5-$');
  });

  it('is not made inside code', () => {
    const { editor } = setup('<pre><code></code></pre>');
    editor.commands.setTextSelection(1);
    type(editor, 'echo $HOME$');
    expect(equations(editor)).toEqual([]);
  });

  it('Ctrl+Shift+E turns the selection into an equation', () => {
    const { editor } = setup('<p>so x^2 grows</p>');
    editor.commands.setTextSelection({ from: 4, to: 7 });
    expect(insertInlineMath(editor)).toBe(true);
    expect(equations(editor)).toEqual(['mathInline:x^2']);
  });

  it('an empty one opens its source, and goes when left empty', () => {
    const { editor, element } = setup('<p>so </p>');
    editor.commands.focus('end');
    insertInlineMath(editor);
    const input = field(element)!;
    expect(document.activeElement).toBe(input);
    key(input, 'Escape');
    expect(equations(editor)).toEqual([]);
    expect(field(element)).toBeNull();
  });
});

describe('block equations', () => {
  it('/math makes one and opens its source, saved as it is typed', () => {
    const { editor, element, queries } = setup('<p>Intro</p><p></p>');
    editor.commands.focus('end');
    const { first } = slash(editor, queries, 'math');
    expect(first.title).toBe('Block equation');
    const input = field(element)!;
    expect(document.activeElement).toBe(input);
    typeInField(input, 'e^{i\\pi} + 1 = 0');
    expect(equations(editor)).toEqual(['mathBlock:e^{i\\pi} + 1 = 0']);
    expect(element.querySelector('.math-block .katex-display')).not.toBeNull();
    // Enter finishes, and the cursor goes to a line below.
    key(input, 'Enter');
    expect(field(element)).toBeNull();
    const { $from } = editor.state.selection;
    expect($from.parent.type.name).toBe('paragraph');
    expect($from.before()).toBeGreaterThan(editor.state.doc.child(0).nodeSize);
  });

  it('Shift+Enter keeps the field open for another line', () => {
    const { editor, element, queries } = setup('<p></p>');
    editor.commands.focus('end');
    slash(editor, queries, 'math');
    const input = field(element)!;
    key(input, 'Enter', { shiftKey: true });
    expect(field(element)).toBe(input);
  });

  it('$$ and a space on an empty line makes one', () => {
    const { editor, element } = setup('<p></p>');
    editor.commands.focus('end');
    type(editor, '$$ ');
    expect(equations(editor)).toEqual(['mathBlock:']);
    expect(field(element)).not.toBeNull();
  });

  it('a click opens it and Escape closes it', () => {
    const { element } = setup(
      '<div data-math-block data-latex="a^2 + b^2"></div><p>after</p>',
    );
    element
      .querySelector('.math-block')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const input = field(element)!;
    expect(input.value).toBe('a^2 + b^2');
    key(input, 'Escape');
    expect(field(element)).toBeNull();
    // Where Escape leaves the selection is checked in the app: happy-dom
    // moves it on focus.
  });

  it('Enter on a selected equation opens it', () => {
    const { editor, element } = setup(
      '<div data-math-block data-latex="a^2 + b^2"></div><p>after</p>',
    );
    editor.commands.setNodeSelection(0);
    key(editor.view.dom, 'Enter');
    expect(field(element)?.value).toBe('a^2 + b^2');
  });

  it('shows why TeX cannot be drawn, with its source', () => {
    const { element } = setup(
      '<div data-math-block data-latex="\\frac{1}{"></div>',
    );
    const block = element.querySelector('.math-block')!;
    expect(block.classList.contains('has-error')).toBe(true);
    expect(block.querySelector('.math-shown')!.textContent).toBe('\\frac{1}{');
    expect(block.querySelector('.math-error')!.textContent).not.toBe('');
  });

  it('takes a change from elsewhere, but not into a field being typed in', () => {
    const { editor, element } = setup(
      '<div data-math-block data-latex="x"></div>',
    );
    const block = element.querySelector('.math-block')!;
    block.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    const input = field(element)!;
    editor.commands.command(({ tr }) => {
      tr.setNodeAttribute(0, 'latex', 'y');
      return true;
    });
    expect(input.value).toBe('x');
    expect(block.querySelector('annotation')?.textContent).toBe('y');
  });

  it('a read-only page only shows it', () => {
    const { editor, element } = setup(
      '<div data-math-block data-latex="x"></div>',
    );
    editor.setEditable(false);
    element
      .querySelector('.math-block')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(field(element)).toBeNull();
  });

  it('copies as Markdown-like text', () => {
    const { editor } = setup(
      '<p>see <span data-math-inline data-latex="x"></span></p><div data-math-block data-latex="y"></div>',
    );
    const text = editor.getText({ blockSeparator: '\n' });
    expect(text).toContain('see $x$');
    expect(text).toContain('$$\ny\n$$');
  });
});

describe('drawMath', () => {
  it('draws, says when empty, and refuses TeX past the cap', () => {
    const target = document.createElement('span');
    expect(drawMath(target, 'x', false).kind).toBe('drawn');
    expect(drawMath(target, '  ', false).kind).toBe('empty');
    const long = drawMath(target, 'x'.repeat(MAX_MATH_LENGTH + 1), true);
    expect(long.kind).toBe('error');
    expect(target.childNodes).toHaveLength(0);
  });

  it('stops runaway macros', () => {
    const target = document.createElement('span');
    const drawing = drawMath(target, '\\def\\a{\\a\\a}\\a', true);
    expect(drawing.kind).toBe('error');
  });
});
