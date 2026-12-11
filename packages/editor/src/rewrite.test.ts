// @vitest-environment happy-dom
import { yUndoPluginKey } from '@tiptap/y-tiptap';
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { createPageEditor, type Editor } from './index.ts';
import {
  holdRewriteTarget,
  releaseRewriteTarget,
  rewriteTarget,
  selectionContent,
  suggestionContent,
  takeSuggestion,
  textAround,
} from './rewrite.ts';
import { UpdateBatcher } from './sync.ts';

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
  return { editor, doc, element };
}

/** The page's HTML without the empty line the editor keeps at the end. */
const html = (editor: Editor) => editor.getHTML().replace(/(?:<p><\/p>)+$/, '');

/** Where the first `text` in the page is. */
function find(editor: Editor, text: string): { from: number; to: number } {
  let found: { from: number; to: number } | undefined;
  editor.state.doc.descendants((node, pos) => {
    if (found || !node.isText) return;
    const at = node.text?.indexOf(text) ?? -1;
    if (at >= 0) found = { from: pos + at, to: pos + at + text.length };
  });
  if (!found) throw new Error(`no "${text}" in the page`);
  return found;
}

/** `html` as a suggestion from the host: page content as a Yjs update. */
function suggestion(editor: Editor, markup: string) {
  const { editor: other, doc } = setup(markup);
  const update = Y.encodeStateAsUpdate(doc);
  other.destroy();
  return suggestionContent(editor, update);
}

/** What `selectionContent` sends, read back as HTML. */
function sent(editor: Editor, range: { from: number; to: number }): string {
  const { editor: reader, doc } = setup('');
  Y.applyUpdate(doc, selectionContent(editor, range));
  return html(reader);
}

describe('selectionContent', () => {
  it('sends part of a line as a paragraph of its words, marks kept', () => {
    const { editor } = setup('<h2>The <strong>big</strong> cat sat</h2>');
    expect(sent(editor, find(editor, 'big'))).toBe(
      '<p><strong>big</strong></p>',
    );
    const { from } = find(editor, 'The');
    const { to } = find(editor, 'cat');
    expect(sent(editor, { from, to })).toBe(
      '<p>The <strong>big</strong> cat</p>',
    );
  });

  it('sends whole blocks as they are', () => {
    const { editor } = setup('<h2>Title</h2><ul><li><p>One</p></li></ul>');
    const { from } = find(editor, 'Title');
    const { to } = find(editor, 'One');
    expect(sent(editor, { from, to })).toBe(
      '<h2>Title</h2><ul><li><p>One</p></li></ul>',
    );
  });
});

describe('textAround', () => {
  it('gives the text either side, capped', () => {
    const { editor } = setup('<p>First line.</p><p>Teh cat. Last words.</p>');
    expect(textAround(editor, find(editor, 'Teh cat.'), 100)).toEqual({
      before: 'First line.\n',
      after: ' Last words.',
    });
    expect(textAround(editor, find(editor, 'Teh cat.'), 4)).toEqual({
      before: 'ne.\n',
      after: ' Las',
    });
  });
});

describe('takeSuggestion', () => {
  it('replaces words in a line with one paragraph, as one undo step', () => {
    const { editor } = setup('<h2>Teh cat sat</h2>');
    holdRewriteTarget(editor, find(editor, 'Teh cat'));
    editor.commands.insertContentAt(find(editor, 'sat').to, '!');
    const content = suggestion(editor, '<p>The <em>cat</em></p>');
    expect(takeSuggestion(editor, content, 'replace')).toBe(true);
    expect(html(editor)).toBe('<h2>The <em>cat</em> sat!</h2>');
    expect(rewriteTarget(editor)).toBeUndefined();
    editor.commands.undo();
    expect(html(editor)).toBe('<h2>Teh cat sat!</h2>');
  });

  it('joins several paragraphs to the line around them', () => {
    const { editor } = setup('<p>Start teh middle end</p>');
    holdRewriteTarget(editor, find(editor, 'teh middle'));
    takeSuggestion(
      editor,
      suggestion(editor, '<p>the first</p><p>the second</p>'),
      'replace',
    );
    expect(html(editor)).toBe('<p>Start the first</p><p>the second end</p>');
  });

  it('gives whole blocks the suggestion’s own blocks', () => {
    const { editor } = setup('<p>Before</p><p>One</p><p>Two</p><p>After</p>');
    holdRewriteTarget(editor, {
      from: find(editor, 'One').from,
      to: find(editor, 'Two').to,
    });
    takeSuggestion(
      editor,
      suggestion(editor, '<h3>Both</h3><ul><li><p>one</p></li></ul>'),
      'replace',
    );
    expect(html(editor)).toBe(
      '<p>Before</p><h3>Both</h3><ul><li><p>one</p></li></ul><p>After</p>',
    );
  });

  it('inserts below the line, leaving the text as it was', () => {
    const { editor } = setup('<p>Teh cat sat.</p><p>Next</p>');
    holdRewriteTarget(editor, find(editor, 'Teh cat'));
    takeSuggestion(editor, suggestion(editor, '<p>The cat</p>'), 'below');
    expect(html(editor)).toBe('<p>Teh cat sat.</p><p>The cat</p><p>Next</p>');
  });

  it('refuses to replace text that is gone, and lets go when asked', () => {
    const { editor } = setup('<p>Keep teh cat here</p>');
    holdRewriteTarget(editor, find(editor, 'teh cat'));
    editor.commands.deleteRange(find(editor, 'teh cat'));
    const content = suggestion(editor, '<p>the cat</p>');
    expect(takeSuggestion(editor, content, 'replace')).toBe(false);
    expect(takeSuggestion(editor, content, 'below')).toBe(true);
    expect(html(editor)).toBe('<p>Keep  here</p><p>the cat</p>');
    holdRewriteTarget(editor, find(editor, 'Keep'));
    releaseRewriteTarget(editor);
    expect(takeSuggestion(editor, content, 'below')).toBe(false);
  });

  it('marks the held text, and follows it through edits from elsewhere', () => {
    const { editor, doc, element } = setup('<p>Teh cat sat</p>');
    holdRewriteTarget(editor, find(editor, 'cat'));
    expect(element.querySelector('.rewrite-target')?.textContent).toBe('cat');
    // Another window types at the start of the line.
    const copy = new Y.Doc();
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(doc));
    const line = copy.getXmlFragment('content').get(0) as Y.XmlElement;
    (line.get(0) as Y.XmlText).insert(0, 'So ');
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(copy, Y.encodeStateVector(doc)));
    expect(rewriteTarget(editor)).toEqual(find(editor, 'cat'));
    takeSuggestion(editor, suggestion(editor, '<p>dog</p>'), 'replace');
    expect(html(editor)).toBe('<p>So Teh dog sat</p>');
  });

  it('sends what it changed apart from typing, marked as the assistant’s', async () => {
    const { editor, doc } = setup('<p>Teh cat</p>');
    const sent: { text: string; by: string | undefined }[] = [];
    const batcher = new UpdateBatcher(doc, (update, by) => {
      const copy = new Y.Doc();
      Y.applyUpdate(copy, update);
      sent.push({ text: copy.getXmlFragment('content').toString(), by });
      return Promise.resolve();
    });
    editor.commands.insertContentAt(1, 'X');
    holdRewriteTarget(editor, find(editor, 'Teh'));
    takeSuggestion(editor, suggestion(editor, '<p>The</p>'), 'replace');
    editor.commands.insertContentAt(find(editor, 'cat').to, 'Y');
    await batcher.flush();
    batcher.destroy();
    expect(sent.map(({ by }) => by)).toEqual([undefined, 'ai', undefined]);
  });
});
