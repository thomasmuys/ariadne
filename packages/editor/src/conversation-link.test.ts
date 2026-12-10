// @vitest-environment happy-dom
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ConversationLink,
  insertConversationLink,
  refreshConversationLinks,
} from './conversation-link.ts';

const A = '2d9e5c4a-0b8f-4e3c-9a7d-4f6b8c0e2a31';

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

function setup(titles: Record<string, string>, ready = () => true) {
  const open = vi.fn();
  const element = document.createElement('div');
  document.body.append(element);
  const editor = new Editor({
    element,
    extensions: [
      StarterKit,
      ConversationLink.configure({ titleOf: (id) => titles[id], open, ready }),
    ],
    content: '<p>See x</p>',
  });
  editors.push(editor);
  insertConversationLink(editor, { from: 5, to: 6 }, { id: A, title: 'Old' });
  const chip = () => element.querySelector<HTMLElement>('a.conversation-link')!;
  return { editor, open, chip };
}

describe('ConversationLink', () => {
  it('shows the current title, follows renames and opens on click', () => {
    const titles: Record<string, string> = { [A]: 'Combat ideas' };
    const { editor, open, chip } = setup(titles);
    expect(chip().textContent).toBe('Combat ideas');
    expect(chip().dataset.conversationLink).toBe(A);
    expect(chip().getAttribute('aria-label')).toBe(
      'Combat ideas, conversation',
    );
    titles[A] = 'Combat';
    refreshConversationLinks(editor);
    expect(chip().textContent).toBe('Combat');
    chip().click();
    expect(open).toHaveBeenCalledWith(A);
    expect(editor.getHTML()).toContain(`data-conversation-link="${A}"`);
  });

  it('keeps the stored title while titles load, and marks a deleted one', () => {
    let ready = false;
    const { editor, open, chip } = setup({}, () => ready);
    expect(chip().textContent).toBe('Old');
    expect(chip().classList.contains('missing')).toBe(false);
    ready = true;
    refreshConversationLinks(editor);
    expect(chip().classList.contains('missing')).toBe(true);
    expect(chip().title).toBe('This conversation was deleted');
    chip().click();
    expect(open).not.toHaveBeenCalled();
  });

  it('reads pasted chips back', () => {
    const { editor } = setup({ [A]: 'Combat' });
    const html = editor.getHTML();
    editor.commands.setContent(html);
    expect(editor.getJSON().content?.[0]?.content?.[1]).toEqual({
      type: 'conversationLink',
      attrs: { conversationId: A, title: 'Combat' },
    });
  });
});
