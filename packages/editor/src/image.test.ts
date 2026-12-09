// @vitest-environment happy-dom
import { fileUrl } from '@ariadne/contracts';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { describe, expect, it } from 'vitest';
import { isImageOnlyPaste, PageImage } from './index.ts';

const STORED = fileUrl('0b7c3a2e-8f6d-4c1a-9e5b-2d4f6a8c0e1f');

function parse(html: string) {
  const editor = new Editor({
    extensions: [StarterKit, PageImage],
    content: html,
  });
  const images: unknown[] = [];
  editor.state.doc.descendants((node) => {
    if (node.type.name === 'image') images.push(node.attrs.src);
  });
  const rendered = editor.getHTML();
  editor.destroy();
  return { images, rendered };
}

describe('PageImage', () => {
  it('has no markdown shortcut for outside images', () => {
    const editor = new Editor({ extensions: [StarterKit, PageImage] });
    editor.commands.insertContent('![a](file://evil/y.png');
    // Type the closing bracket the way a keypress would, to run input rules.
    const { view } = editor;
    const at = view.state.selection.from;
    const handled = view.someProp('handleTextInput', (f) =>
      f(view, at, at, ')', () => view.state.tr.insertText(')', at, at)),
    );
    let images = 0;
    editor.state.doc.descendants((node) => {
      if (node.type.name === 'image') images++;
    });
    expect(handled).toBeFalsy();
    expect(images).toBe(0);
    editor.destroy();
  });

  it('keeps images stored by the host', () => {
    expect(parse(`<img src="${STORED}">`).images).toEqual([STORED]);
  });

  it('drops every other image source from pasted HTML', () => {
    const { images, rendered } = parse(
      [
        '<img src="file://attacker/share/x.png">',
        '<img src="file:///C:/Users/me/secret.png">',
        '<img src="https://example.com/a.png">',
        '<img src="data:image/png;base64,AAAA">',
        `<img src="${STORED}?x">`,
        '<p>text stays</p>',
      ].join(''),
    );
    expect(images).toEqual([]);
    expect(rendered).not.toMatch(/file:|https:|data:/);
    expect(rendered).toContain('text stays');
  });
});

function clipboard(parts: {
  image?: boolean;
  text?: string;
  html?: string;
}): DataTransfer {
  const data = new DataTransfer();
  if (parts.image) {
    data.items.add(
      new File([new Uint8Array(4)], 'p.png', { type: 'image/png' }),
    );
  }
  if (parts.text) data.setData('text/plain', parts.text);
  if (parts.html) data.setData('text/html', parts.html);
  return data;
}

describe('isImageOnlyPaste', () => {
  it('takes a plain image, or an image with only an <img> tag', () => {
    expect(isImageOnlyPaste(clipboard({ image: true }))).toBe(true);
    expect(
      isImageOnlyPaste(
        clipboard({ image: true, html: '<meta charset="utf-8"><img src="x">' }),
      ),
    ).toBe(true);
  });

  it('leaves Office-style pastes (picture plus content) to the editor', () => {
    expect(isImageOnlyPaste(clipboard({ image: true, text: 'A1\tB1' }))).toBe(
      false,
    );
    expect(
      isImageOnlyPaste(
        clipboard({ image: true, html: '<table><tr><td>A1</td></tr></table>' }),
      ),
    ).toBe(false);
    expect(isImageOnlyPaste(clipboard({ text: 'plain' }))).toBe(false);
  });
});
