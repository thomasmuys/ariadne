// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { createPageEditor, type Editor } from './index.ts';
import type { DiagramDrawing } from './code-diagram.ts';

const editors: Editor[] = [];
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
});
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
  document.body.replaceChildren();
  vi.useRealTimers();
});

/** A stand-in for Mermaid that answers when told to. */
function stubRenderer() {
  const asked: { source: string; answer: (d: DiagramDrawing) => void }[] = [];
  const render = (source: string) =>
    new Promise<DiagramDrawing>((answer) => asked.push({ source, answer }));
  return { render, asked };
}

/** A page with a diagram between two lines (JSON: happy-dom misreads `-->` in HTML). */
function page(source: string, language = 'mermaid') {
  const code = {
    type: 'codeBlock',
    attrs: { language },
    ...(source ? { content: [{ type: 'text', text: source }] } : {}),
  };
  const line = (text: string) => ({
    type: 'paragraph',
    content: [{ type: 'text', text }],
  });
  return { type: 'doc', content: [line('Above'), code, line('Below')] };
}

const DIAGRAM = page('flowchart LR\nA --> B');

function setup(content: object = DIAGRAM) {
  const element = document.createElement('div');
  document.body.append(element);
  const stub = stubRenderer();
  const editor = createPageEditor({
    element,
    doc: new Y.Doc(),
    renderDiagram: stub.render,
  });
  editors.push(editor);
  editor.commands.setContent(content);
  const block = () => element.querySelector<HTMLElement>('.code-block')!;
  const picture = () => block().querySelector<HTMLImageElement>('img')!;
  const message = () =>
    block().querySelector('.code-diagram-message')!.textContent;
  return { editor, element, block, picture, message, ...stub };
}

/** The position just inside the first code block's text. */
function codeStart(editor: Editor): number {
  let at = -1;
  editor.state.doc.forEach((node, pos) => {
    if (at < 0 && node.type.name === 'codeBlock') at = pos + 1;
  });
  return at;
}

const settle = () => vi.advanceTimersByTimeAsync(0);

describe('a code block set to Mermaid', () => {
  it('shows the picture and hides its code until the cursor is in it', async () => {
    const { editor, block, picture, asked } = setup();
    editor.commands.setTextSelection(2);
    await settle();
    expect(asked.map((a) => a.source)).toEqual(['flowchart LR\nA --> B']);
    expect(block().classList.contains('is-diagram')).toBe(true);
    asked[0]!.answer({ svg: '<svg/>', title: 'Flow' });
    await settle();
    expect(picture().hidden).toBe(false);
    expect(picture().alt).toBe('Diagram: Flow');
    expect(block().classList.contains('shows-source')).toBe(false);
    editor.commands.setTextSelection(codeStart(editor) + 3);
    expect(block().classList.contains('shows-source')).toBe(true);
    editor.commands.setTextSelection(2);
    expect(block().classList.contains('shows-source')).toBe(false);
  });

  it('draws again after a pause in typing, and drops older answers', async () => {
    const { editor, picture, message, asked } = setup();
    await settle();
    asked[0]!.answer({ svg: '<svg id="one"/>' });
    await settle();
    const end = codeStart(editor) + 'flowchart LR\nA --> B'.length;
    editor.commands.insertContentAt(end, ' --> C');
    await vi.advanceTimersByTimeAsync(100);
    editor.commands.insertContentAt(end + 6, ' --> D');
    await vi.advanceTimersByTimeAsync(299);
    expect(asked).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(asked.at(-1)!.source).toBe('flowchart LR\nA --> B --> C --> D');
    // An older answer that lands late is dropped.
    editor.commands.insertContentAt(end + 12, '!');
    await vi.advanceTimersByTimeAsync(300);
    asked[2]!.answer({ error: 'Parse error' });
    asked[1]!.answer({ svg: '<svg id="stale"/>' });
    await settle();
    expect(message()).toBe('Parse error');
    expect(picture().hidden).toBe(true);
  });

  it('keeps the code in sight with the reason when it cannot be drawn', async () => {
    const { editor, block, message, asked } = setup();
    editor.commands.setTextSelection(2);
    await settle();
    asked[0]!.answer({ error: 'Parse error on line 2' });
    await settle();
    expect(message()).toBe('Parse error on line 2');
    expect(block().classList.contains('shows-source')).toBe(true);
  });

  it('says what to write when empty, and refuses a source past the cap', async () => {
    const empty = setup(page(''));
    await settle();
    expect(empty.asked).toHaveLength(0);
    expect(empty.message()).toContain('Mermaid');
    expect(empty.block().classList.contains('shows-source')).toBe(true);
    const long = setup(page('a'.repeat(20_001)));
    await settle();
    expect(long.asked).toHaveLength(0);
    expect(long.message()).toContain('Too long');
  });

  it('a click on the picture moves the cursor into the code', async () => {
    const { editor, block, asked } = setup();
    editor.commands.setTextSelection(2);
    await settle();
    asked[0]!.answer({ svg: '<svg/>' });
    await settle();
    block()
      .querySelector('.code-diagram')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(editor.state.selection.$from.parent.type.name).toBe('codeBlock');
    expect(block().classList.contains('shows-source')).toBe(true);
  });

  it('is plain code again once set to another language', async () => {
    const { editor, block } = setup();
    await settle();
    editor.commands.command(({ tr }) => {
      tr.setNodeAttribute(codeStart(editor) - 1, 'language', 'python');
      return true;
    });
    expect(block().classList.contains('is-diagram')).toBe(false);
    expect(block().querySelector('.code-diagram')).toBeNull();
  });

  it('is plain code in an editor that draws no diagrams', () => {
    const element = document.createElement('div');
    document.body.append(element);
    const editor = createPageEditor({ element, doc: new Y.Doc() });
    editors.push(editor);
    editor.commands.setContent(DIAGRAM);
    expect(element.querySelector('.code-diagram')).toBeNull();
    expect(element.querySelector('.code-block.is-diagram')).toBeNull();
  });
});
