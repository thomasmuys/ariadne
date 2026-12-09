// @vitest-environment happy-dom
import { TextSelection } from '@tiptap/pm/state';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  beginComment,
  cancelComment,
  commentPending,
  commentRange,
  commitComment,
  createPageEditor,
  removeComment,
  PAGE_FRAGMENT,
  revealComment,
  setCommentThreads,
  type Editor,
} from './index.ts';

const A = '0b7c3a2e-8f6d-4c1a-9e5b-2d4f6a8c0e1f';
const B = '1c8d4b3f-9a7e-4d2b-8f6c-3e5a7b9d1f20';

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function setup(text = 'Enemies spawn in waves') {
  const element = document.createElement('div');
  document.body.append(element);
  const doc = new Y.Doc();
  const openThreads = vi.fn();
  const editor = createPageEditor({ element, doc, openThreads });
  editors.push(editor);
  editor.commands.setContent(`<p>${text}</p>`);
  return { editor, element, doc, openThreads };
}

function select(editor: Editor, word: string): void {
  const start = editor.state.doc.textContent.indexOf(word) + 1;
  editor.view.dispatch(
    editor.state.tr.setSelection(
      TextSelection.create(editor.state.doc, start, start + word.length),
    ),
  );
}

const marked = (editor: Editor, id: string) => {
  const range = commentRange(editor, id);
  return range && editor.state.doc.textBetween(range.from, range.to);
};

describe('comments', () => {
  it('marks the selected passage once the comment is saved', () => {
    const { editor } = setup();
    select(editor, 'spawn');
    expect(beginComment(editor)).toEqual({ quote: 'spawn' });
    expect(commentPending(editor)).toBe(true);
    expect(commitComment(editor, A)).toBe(true);
    expect(commentPending(editor)).toBe(false);
    expect(marked(editor, A)).toBe('spawn');
  });

  it('follows the passage through edits made while the comment is written', () => {
    const { editor, doc } = setup();
    select(editor, 'waves');
    beginComment(editor);
    // Text added before it, here and from elsewhere.
    editor.commands.insertContentAt(1, 'Big ');
    const other = new Y.Doc();
    Y.applyUpdate(other, Y.encodeStateAsUpdate(doc));
    const run = (
      other.getXmlFragment(PAGE_FRAGMENT).get(0) as Y.XmlElement
    ).get(0) as Y.XmlText;
    run.insert(0, 'Note: ');
    Y.applyUpdate(doc, Y.encodeStateAsUpdate(other, Y.encodeStateVector(doc)));
    expect(editor.state.doc.textContent).toBe(
      'Note: Big Enemies spawn in waves',
    );
    expect(commitComment(editor, A)).toBe(true);
    expect(marked(editor, A)).toBe('waves');
  });

  it('gives up when the passage is deleted meanwhile, and on cancel', () => {
    const { editor } = setup();
    select(editor, 'waves');
    beginComment(editor);
    editor.commands.setContent('<p>Other text</p>');
    expect(commitComment(editor, A)).toBe(false);
    select(editor, 'text');
    beginComment(editor);
    cancelComment(editor);
    expect(commentPending(editor)).toBe(false);
    expect(commitComment(editor, A)).toBe(false);
  });

  it('starts nothing without a selection', () => {
    const { editor } = setup();
    expect(beginComment(editor)).toBeUndefined();
  });

  it('highlights only open threads, the active one strongest', () => {
    const { editor, element } = setup();
    select(editor, 'Enemies spawn');
    beginComment(editor);
    commitComment(editor, A);
    select(editor, 'spawn in');
    beginComment(editor);
    commitComment(editor, B);
    // Overlapping passages each keep their own thread.
    expect(marked(editor, A)).toBe('Enemies spawn');
    expect(marked(editor, B)).toBe('spawn in');
    expect(element.querySelector('.comment-passage')).toBeNull();

    setCommentThreads(editor, [A], A);
    const highlighted = [...element.querySelectorAll('.comment-passage')];
    expect(highlighted.map((e) => e.textContent).join('')).toBe(
      'Enemies spawn',
    );
    expect(element.querySelector('.is-active')).not.toBeNull();
    setCommentThreads(editor, []);
    expect(element.querySelector('.comment-passage')).toBeNull();
  });

  it('opens the threads under a click and reveals a passage', () => {
    const { editor, element, openThreads } = setup();
    select(editor, 'spawn');
    beginComment(editor);
    commitComment(editor, A);
    setCommentThreads(editor, [A]);
    element
      .querySelector('[data-comment]')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    expect(openThreads).toHaveBeenCalledWith([A]);

    expect(revealComment(editor, A)).toBe(true);
    expect(editor.state.selection.from).toBe(commentRange(editor, A)!.from);
    expect(revealComment(editor, B)).toBe(false);
  });

  it('keeps highlights in place while typing, and drops removed marks', () => {
    const { editor, element } = setup();
    select(editor, 'waves');
    beginComment(editor);
    commitComment(editor, A);
    setCommentThreads(editor, [A]);
    editor.commands.insertContentAt(1, 'Big ');
    const shown = () =>
      [...element.querySelectorAll('.comment-passage')]
        .map((e) => e.textContent)
        .join('');
    expect(shown()).toBe('waves');
    removeComment(editor, A);
    expect(commentRange(editor, A)).toBeUndefined();
    expect(shown()).toBe('');
  });

  it('undoes the mark as its own step', () => {
    const { editor } = setup();
    select(editor, 'spawn');
    beginComment(editor);
    commitComment(editor, A);
    editor.commands.undo();
    expect(commentRange(editor, A)).toBeUndefined();
    expect(editor.state.doc.textContent).toBe('Enemies spawn in waves');
  });
});
