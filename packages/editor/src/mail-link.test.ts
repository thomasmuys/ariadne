// @vitest-environment happy-dom
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { insertMailLink, MailLink, refreshMailLinks } from './mail-link.ts';

const ID = '<a"b(c)@mail.example.com>';

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

function setup(subjects: Record<string, string>, ready = () => true) {
  const open = vi.fn();
  const element = document.createElement('div');
  document.body.append(element);
  const editor = new Editor({
    element,
    extensions: [
      StarterKit,
      MailLink.configure({ titleOf: (id) => subjects[id], open, ready }),
    ],
    content: '<p>See x</p>',
  });
  editors.push(editor);
  insertMailLink(
    editor,
    { from: 5, to: 6 },
    { messageId: ID, subject: 'Lunch?' },
  );
  const chip = () => element.querySelector<HTMLElement>('a.mail-link')!;
  return { editor, open, chip };
}

describe('MailLink', () => {
  it('shows the subject and opens the message on click', () => {
    const { open, chip } = setup({ [ID]: 'Lunch on Friday?' });
    expect(chip().textContent).toBe('Lunch on Friday?');
    expect(chip().getAttribute('aria-label')).toBe('Lunch on Friday?, mail');
    expect(chip().title).toBe('Open in Mail');
    chip().click();
    expect(open).toHaveBeenCalledWith(ID);
  });

  it('waits for the inbox before saying a message is gone', () => {
    let ready = false;
    const { editor, open, chip } = setup({}, () => ready);
    expect(chip().textContent).toBe('Lunch?');
    expect(chip().classList.contains('missing')).toBe(false);
    // A click meanwhile still asks the app, which shows why it cannot open.
    chip().click();
    expect(open).toHaveBeenCalledWith(ID);
    open.mockClear();
    ready = true;
    refreshMailLinks(editor);
    expect(chip().classList.contains('missing')).toBe(true);
    expect(chip().textContent).toBe('Lunch?');
    expect(chip().title).toBe('This message is no longer in the inbox');
    chip().click();
    expect(open).not.toHaveBeenCalled();
  });

  it('reads copied chips back, and refuses an id that is no Message-ID', () => {
    const { editor } = setup({ [ID]: 'Lunch?' });
    editor.commands.setContent(editor.getHTML());
    expect(editor.getJSON().content?.[0]?.content?.[1]).toEqual({
      type: 'mailLink',
      attrs: { messageId: ID, title: 'Lunch?' },
    });
    editor.commands.setContent(
      '<p><a data-mail-link="javascript:x">Bad</a></p>',
    );
    expect(editor.getJSON().content?.[0]?.content).toEqual([
      { type: 'text', text: 'Bad' },
    ]);
  });
});
