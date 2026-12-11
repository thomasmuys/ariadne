// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  createPageEditor,
  headingElement,
  MAX_OUTLINE_HEADINGS,
  outlineHeadings,
  placeCursorAtHeading,
  type Editor,
} from './index.ts';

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

const heading = (level: number, text: string) => ({
  type: 'heading',
  attrs: { level },
  content: text ? [{ type: 'text', text }] : [],
});
const paragraph = (text: string) => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});

describe('a page outline', () => {
  it('lists the top-level headings in order, with their levels', () => {
    const editor = setup();
    editor.commands.setContent({
      type: 'doc',
      content: [
        heading(1, 'Goals'),
        paragraph('Why'),
        heading(2, '  Scope  '),
        heading(3, ''),
        {
          type: 'blockquote',
          content: [heading(2, 'Quoted')],
        },
      ],
    });
    const found = outlineHeadings(editor.state.doc);
    expect(found.map(({ level, text }) => ({ level, text }))).toEqual([
      { level: 1, text: 'Goals' },
      { level: 2, text: 'Scope' },
      { level: 3, text: '' },
    ]);
    expect(editor.state.doc.nodeAt(found[1]!.pos)?.textContent).toBe(
      '  Scope  ',
    );
  });

  it('lists headings in columns, column by column', () => {
    const editor = setup();
    editor.commands.setContent({
      type: 'doc',
      content: [
        heading(1, 'Top'),
        {
          type: 'columnList',
          content: [
            { type: 'column', content: [heading(2, 'Left'), paragraph('l')] },
            { type: 'column', content: [heading(2, 'Right')] },
          ],
        },
      ],
    });
    const found = outlineHeadings(editor.state.doc);
    expect(found.map(({ text }) => text)).toEqual(['Top', 'Left', 'Right']);
    for (const { pos, text } of found) {
      expect(editor.state.doc.nodeAt(pos)?.textContent).toBe(text);
      expect(headingElement(editor, pos)?.textContent).toBe(text);
    }
  });

  it('stops at its limit and cuts long headings', () => {
    const editor = setup();
    editor.commands.setContent({
      type: 'doc',
      content: Array.from({ length: MAX_OUTLINE_HEADINGS + 5 }, (_, i) =>
        heading(2, i === 0 ? 'x'.repeat(1000) : `H${i}`),
      ),
    });
    const found = outlineHeadings(editor.state.doc);
    expect(found).toHaveLength(MAX_OUTLINE_HEADINGS);
    expect(found[0]!.text).toHaveLength(200);
  });

  it('finds a heading and puts the cursor at its start', () => {
    const editor = setup();
    editor.commands.setContent({
      type: 'doc',
      content: [paragraph('Intro'), heading(2, 'Plan'), paragraph('End')],
    });
    const [plan] = outlineHeadings(editor.state.doc);
    expect(headingElement(editor, plan!.pos)?.textContent).toBe('Plan');
    expect(placeCursorAtHeading(editor, plan!.pos)).toBe(true);
    expect(editor.state.selection.from).toBe(plan!.pos + 1);
    // Not a heading any more: nothing to go to.
    editor.commands.setContent({ type: 'doc', content: [paragraph('Plan')] });
    expect(headingElement(editor, plan!.pos)).toBeUndefined();
    expect(placeCursorAtHeading(editor, plan!.pos)).toBe(false);
  });
});
