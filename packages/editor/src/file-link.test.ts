// @vitest-environment happy-dom
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { itemLinks } from './item-links.ts';

const PATH = '/home/me/game/docs/Design notes.pdf';

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
});

function setup(content: string) {
  const openProjectFile = vi.fn();
  const element = document.createElement('div');
  document.body.append(element);
  const editor = new Editor({
    element,
    extensions: [StarterKit, ...itemLinks({ openProjectFile })],
    content,
  });
  editors.push(editor);
  const chip = () => element.querySelector<HTMLElement>('a.file-link');
  return { editor, openProjectFile, chip };
}

describe('FileLink', () => {
  it('shows the file’s name and opens the file on click', () => {
    const { openProjectFile, chip } = setup(
      `<p>See <a data-file-link="${PATH}">old name.pdf</a></p>`,
    );
    expect(chip()?.textContent).toBe('Design notes.pdf');
    expect(chip()?.getAttribute('aria-label')).toBe('Design notes.pdf, file');
    expect(chip()?.title).toBe('Open in its app');
    chip()?.click();
    expect(openProjectFile).toHaveBeenCalledWith(PATH);
  });

  it('reads copied chips back, and takes a Windows path', () => {
    const windows = 'C:\\Users\\me\\game\\build.log';
    const { editor, chip } = setup(
      `<p><a data-file-link="${windows}">x</a></p>`,
    );
    expect(chip()?.textContent).toBe('build.log');
    editor.commands.setContent(editor.getHTML());
    expect(editor.getJSON().content?.[0]?.content?.[0]).toEqual({
      type: 'fileLink',
      attrs: { path: windows, title: 'build.log', line: null },
    });
  });

  it('shows the line it points at, and keeps it when copied', () => {
    const { editor, chip, openProjectFile } = setup(
      `<p><a data-file-link="${PATH}" data-line="42">x</a></p>`,
    );
    expect(chip()?.textContent).toBe('Design notes.pdf:42');
    expect(chip()?.getAttribute('aria-label')).toBe(
      'Design notes.pdf:42, file',
    );
    expect(editor.getText()).toBe('Design notes.pdf:42');
    editor.commands.setContent(editor.getHTML());
    expect(editor.getJSON().content?.[0]?.content?.[0]).toMatchObject({
      attrs: {
        path: PATH,
        title: 'Design notes.pdf',
        line: 42,
      },
    });
    chip()?.click();
    expect(openProjectFile).toHaveBeenCalledWith(PATH);
  });

  it('ignores a line that is not a line number', () => {
    const { editor, chip } = setup(
      `<p><a data-file-link="${PATH}" data-line="0">x</a> <a data-file-link="${PATH}" data-line="4a">y</a></p>`,
    );
    expect(chip()?.textContent).toBe('Design notes.pdf');
    expect(editor.getHTML()).not.toContain('data-line');
  });
});
