// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  createPageEditor,
  findMatches,
  findStatus,
  findStep,
  MAX_FIND_MATCHES,
  replaceAllMatches,
  replaceMatch,
  selectFindMatch,
  setFindQuery,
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

/** The page's text, one line per block. */
function text(editor: Editor): string {
  return editor.state.doc.textBetween(0, editor.state.doc.content.size, '\n');
}

/** The texts marked as matches on screen, the current one in brackets. */
function marked(editor: Editor): string[] {
  return [...editor.view.dom.querySelectorAll('.find-match')].map((node) =>
    node.classList.contains('find-match-active')
      ? `[${node.textContent}]`
      : (node.textContent ?? ''),
  );
}

describe('find', () => {
  it('counts every match in a 400-paragraph page, ignoring case', () => {
    const paragraphs = Array.from(
      { length: 400 },
      (_, i) => `<p>Line ${i}: the Word, a word and wordy.</p>`,
    );
    const editor = setup(paragraphs.join(''));
    setFindQuery(editor, 'word');
    expect(findStatus(editor)).toEqual({
      query: 'word',
      matches: 1200,
      active: 0,
    });
  });

  it('marks the matches without changing the page', () => {
    const editor = setup('<p>One <strong>fi</strong>sh, two fish.</p>');
    const before = editor.getJSON();
    setFindQuery(editor, 'fish');
    // A match across a bold part counts once.
    expect(findStatus(editor).matches).toBe(2);
    expect(marked(editor)).toEqual(['[fi]', '[sh]', 'fish']);
    expect(editor.getJSON()).toEqual(before);
  });

  it('starts at the first match from the cursor and steps round', () => {
    const editor = setup('<p>a cat, a cat, a cat</p>');
    editor.commands.setTextSelection(5);
    setFindQuery(editor, 'cat');
    expect(findStatus(editor).active).toBe(1);
    findStep(editor, true);
    expect(findStatus(editor).active).toBe(2);
    findStep(editor, true);
    expect(findStatus(editor).active).toBe(0);
    findStep(editor, false);
    expect(findStatus(editor).active).toBe(2);
  });

  it('finds text as typed, not as a pattern', () => {
    const editor = setup('<p>1+1 (a.b) a-b axb</p>');
    setFindQuery(editor, 'a.b');
    expect(findStatus(editor).matches).toBe(1);
    setFindQuery(editor, '1+1 (');
    expect(findStatus(editor).matches).toBe(1);
  });

  it('keeps a match inside one block', () => {
    const editor = setup('<p>end</p><p>start</p>');
    setFindQuery(editor, 'endstart');
    expect(findStatus(editor).matches).toBe(0);
  });

  it('follows edits to the page', () => {
    const editor = setup('<p>cat</p>');
    setFindQuery(editor, 'cat');
    editor.commands.insertContentAt(
      editor.state.doc.content.size,
      '<p>cat</p>',
    );
    expect(findStatus(editor).matches).toBe(2);
  });

  it('makes a match typed after the find the current one', () => {
    const editor = setup('<p>dog</p>');
    setFindQuery(editor, 'cat');
    editor.commands.insertContentAt(editor.state.doc.content.size, 'cat');
    expect(findStatus(editor)).toMatchObject({ matches: 1, active: 0 });
    expect(replaceMatch(editor, 'cow')).toBe(true);
  });

  it('ends with an empty find', () => {
    const editor = setup('<p>cat</p>');
    setFindQuery(editor, 'cat');
    setFindQuery(editor, '');
    expect(findStatus(editor)).toEqual({ query: '', matches: 0, active: -1 });
    expect(marked(editor)).toEqual([]);
  });

  it('stops counting at the cap', () => {
    const editor = setup(`<p>${'a'.repeat(MAX_FIND_MATCHES + 10)}</p>`);
    expect(findMatches(editor.state.doc, 'a')).toHaveLength(MAX_FIND_MATCHES);
  });

  it('selects the current match', () => {
    const editor = setup('<p>a cat</p>');
    setFindQuery(editor, 'CAT');
    selectFindMatch(editor);
    const { from, to } = editor.state.selection;
    expect(editor.state.doc.textBetween(from, to)).toBe('cat');
  });
});

describe('replace', () => {
  it('replaces the current match and moves to the next', () => {
    const editor = setup('<p>cat cat cat</p>');
    setFindQuery(editor, 'cat');
    findStep(editor, true);
    expect(replaceMatch(editor, 'dog')).toBe(true);
    expect(text(editor)).toBe('cat dog cat');
    expect(marked(editor)).toEqual(['cat', '[cat]']);
  });

  it('does not find again inside the new text', () => {
    const editor = setup('<p>a a</p>');
    setFindQuery(editor, 'a');
    replaceMatch(editor, 'aa');
    expect(text(editor)).toBe('aa a');
    expect(findStatus(editor).active).toBe(2);
  });

  it('replaces all as one step undo takes back', () => {
    const editor = setup('<p>a cat</p><p>Cat <em>cat</em></p>');
    editor.commands.focus('end');
    editor.commands.insertContent('!');
    setFindQuery(editor, 'cat');
    expect(replaceAllMatches(editor, 'dog')).toBe(3);
    expect(text(editor)).toBe('a dog\ndog dog!');
    expect(findStatus(editor).matches).toBe(0);
    editor.commands.undo();
    expect(text(editor)).toBe('a cat\nCat cat!');
    expect(findStatus(editor).matches).toBe(3);
    // Replace works again on what came back.
    expect(replaceMatch(editor, 'cow')).toBe(true);
  });

  it('deletes the matches when the new text is empty', () => {
    const editor = setup('<p>a-b-c</p>');
    setFindQuery(editor, '-');
    replaceAllMatches(editor, '');
    expect(text(editor)).toBe('abc');
  });

  it('changes nothing in a read-only editor', () => {
    const editor = setup('<p>cat</p>');
    editor.setEditable(false);
    setFindQuery(editor, 'cat');
    expect(replaceMatch(editor, 'dog')).toBe(false);
    expect(replaceAllMatches(editor, 'dog')).toBe(0);
    expect(text(editor)).toBe('cat');
  });
});
