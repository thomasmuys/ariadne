// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import {
  createPageEditor,
  pageBodyLabel,
  refreshEditorLabel,
  type Editor,
} from './index.ts';

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function mount(label?: () => string): Editor {
  const element = document.createElement('div');
  document.body.append(element);
  const editor = createPageEditor({
    element,
    doc: new Y.Doc(),
    ...(label ? { label } : {}),
  });
  editors.push(editor);
  return editor;
}

describe('editor accessible name', () => {
  it('names the text box after the page and follows a rename', () => {
    let title = 'Game design notes';
    const editor = mount(() => pageBodyLabel(title));
    const box = editor.view.dom;
    expect(box.getAttribute('role')).toBe('textbox');
    expect(box.getAttribute('aria-label')).toBe('Game design notes, page body');
    expect(box.classList.contains('page-editor')).toBe(true);
    title = 'Level ideas';
    refreshEditorLabel(editor);
    expect(box.getAttribute('aria-label')).toBe('Level ideas, page body');
    // Typing keeps the name.
    editor.commands.insertContent('Hello');
    expect(box.getAttribute('aria-label')).toBe('Level ideas, page body');
  });

  it('calls an untitled page Untitled', () => {
    expect(pageBodyLabel('  ')).toBe('Untitled, page body');
  });

  it('keeps the name on a read-only editor', () => {
    const editor = mount(() => 'Plan as of Today 10:00');
    editor.setEditable(false);
    expect(editor.view.dom.getAttribute('aria-label')).toBe(
      'Plan as of Today 10:00',
    );
  });

  it('leaves the name out when none is given', () => {
    const editor = mount();
    expect(editor.view.dom.hasAttribute('aria-label')).toBe(false);
  });

  it('ignores a refresh after the editor is gone', () => {
    const editor = mount(() => 'Notes, page body');
    editor.destroy();
    expect(() => refreshEditorLabel(editor)).not.toThrow();
  });
});
