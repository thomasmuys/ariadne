// @vitest-environment happy-dom
import { fileUrl } from '@ariadne/contracts';
import { Editor } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { describe, expect, it } from 'vitest';
import { pastedFiles, PageImage } from './index.ts';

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
  file?: string;
  text?: string;
  html?: string;
}): DataTransfer {
  const data = new DataTransfer();
  if (parts.file) {
    data.items.add(new File([new Uint8Array(4)], parts.file, { type: '' }));
  }
  if (parts.text) data.setData('text/plain', parts.text);
  if (parts.html) data.setData('text/html', parts.html);
  return data;
}

const names = (files: File[]) => files.map((file) => file.name);

describe('pastedFiles', () => {
  it('takes plain files, or an image with only an <img> tag', () => {
    expect(names(pastedFiles(clipboard({ file: 'p.png' })))).toEqual(['p.png']);
    expect(names(pastedFiles(clipboard({ file: 'talk.mp3' })))).toEqual([
      'talk.mp3',
    ]);
    expect(
      names(
        pastedFiles(
          clipboard({
            file: 'p.png',
            html: '<meta charset="utf-8"><img src="x">',
          }),
        ),
      ),
    ).toEqual(['p.png']);
    expect(
      names(
        pastedFiles(clipboard({ file: 'p.png', html: '<!-- <b>x</b> -->' })),
      ),
    ).toEqual(['p.png']);
    // A '>' inside an attribute is still part of the tag, not text.
    expect(
      names(
        pastedFiles(
          clipboard({ file: 'p.png', html: '<img alt="a>b" src="x">&nbsp;' }),
        ),
      ),
    ).toEqual(['p.png']);
  });

  it('leaves Office-style pastes (picture plus content) to the editor', () => {
    expect(pastedFiles(clipboard({ file: 'p.png', text: 'A1\tB1' }))).toEqual(
      [],
    );
    expect(
      pastedFiles(
        clipboard({
          file: 'p.png',
          html: '<table><tr><td>A1</td></tr></table>',
        }),
      ),
    ).toEqual([]);
    expect(
      pastedFiles(
        clipboard({ file: 'p.png', html: '<img src="x"><p>&amp; caption</p>' }),
      ),
    ).toEqual([]);
    expect(pastedFiles(clipboard({ text: 'plain' }))).toEqual([]);
    expect(pastedFiles(null)).toEqual([]);
  });
});
