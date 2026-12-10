// @vitest-environment happy-dom
import { fileUrl } from '@ariadne/contracts';
import { Slice } from '@tiptap/pm/model';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import {
  createPageEditor,
  fileTypeLabel,
  type Editor,
  type PageEditorOptions,
} from './index.ts';

const ID = '0b7c3a2e-8f6d-4c1a-9e5b-2d4f6a8c0e1f';
const SRC = fileUrl(ID);

const editors: Editor[] = [];
afterEach(() => {
  for (const editor of editors.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function setup(options: Partial<PageEditorOptions> = {}) {
  const element = document.createElement('div');
  document.body.append(element);
  const editor = createPageEditor({ element, doc: new Y.Doc(), ...options });
  editors.push(editor);
  return { editor, element };
}

const fileHtml = (attrs: Record<string, string>) =>
  `<div ${Object.entries(attrs)
    .map(([name, value]) => `${name}="${value}"`)
    .join(' ')}>x</div>`;

describe('FileBlock', () => {
  it('shows a PDF to read, with its name, type and size', () => {
    const { editor, element } = setup({ openFile: () => {} });
    editor.commands.setContent(
      fileHtml({
        'data-file': SRC,
        'data-name': 'Report.pdf',
        'data-type': 'application/pdf',
        'data-size': String(1.5 * 1024 * 1024),
      }),
    );
    const block = element.querySelector('.file-block')!;
    expect(block.getAttribute('data-kind')).toBe('pdf');
    expect(block.querySelector('iframe')?.getAttribute('src')).toBe(
      `${SRC}#navpanes=0&view=FitH`,
    );
    expect(block.querySelector('.file-block-name')?.textContent).toBe(
      'Report.pdf',
    );
    expect(block.querySelector('.file-block-details')?.textContent).toBe(
      'PDF · 1.5 MB',
    );
  });

  it('gives sound and video a player', () => {
    const { editor, element } = setup();
    editor.commands.setContent(
      fileHtml({ 'data-file': SRC, 'data-type': 'audio/mpeg' }) +
        fileHtml({ 'data-file': SRC, 'data-type': 'video/mp4' }),
    );
    const audio = element.querySelector('audio')!;
    expect(audio.getAttribute('src')).toBe(SRC);
    expect(audio.controls).toBe(true);
    expect(element.querySelector('video')?.getAttribute('src')).toBe(SRC);
  });

  it('shows anything else as a card that opens the file', () => {
    const openFile = vi.fn();
    const { editor, element } = setup({ openFile });
    editor.commands.setContent(
      fileHtml({
        'data-file': SRC,
        'data-name': 'photos.zip',
        'data-type': 'application/octet-stream',
        'data-size': '2048',
      }),
    );
    const block = element.querySelector('.file-block')!;
    expect(block.querySelector('iframe, audio, video')).toBeNull();
    expect(block.querySelector('.file-block-details')?.textContent).toBe(
      'ZIP · 2 KB',
    );
    const open = block.querySelector('button')!;
    expect(open.getAttribute('aria-label')).toBe('Open, photos.zip');
    open.click();
    expect(openFile).toHaveBeenCalledWith({ id: ID, name: 'photos.zip' });
  });

  it('hides Open when the app cannot open files', () => {
    const { editor, element } = setup();
    editor.commands.setContent(fileHtml({ 'data-file': SRC }));
    expect(element.querySelector('button')?.hidden).toBe(true);
  });

  it('only takes files the host stores', () => {
    const { editor, element } = setup();
    editor.commands.setContent(
      fileHtml({ 'data-file': 'file:///etc/passwd', 'data-type': 'video/mp4' }),
    );
    expect(element.querySelector('.file-block, video')).toBeNull();
    expect(editor.getHTML()).not.toContain('passwd"');
  });

  it('stores pasted files: images as images, the rest as file blocks', async () => {
    const uploadImage = vi.fn(async () => SRC);
    const uploadFile = vi.fn(async () => ({
      src: SRC,
      type: 'audio/mpeg',
      size: 9,
    }));
    const { editor } = setup({ uploadImage, uploadFile });
    const data = new DataTransfer();
    data.items.add(new File(['x'], 'cat.png', { type: 'image/png' }));
    data.items.add(new File(['ID3'], 'talk.mp3', { type: 'audio/mpeg' }));
    const { view } = editor;
    const handled = view.someProp('handlePaste', (paste) =>
      paste(view, { clipboardData: data } as ClipboardEvent, Slice.empty),
    );
    expect(handled).toBe(true);
    await vi.waitFor(() => expect(uploadFile).toHaveBeenCalled());
    await vi.waitFor(() =>
      expect(
        editor.state.doc.content.content.map((node) => node.type.name),
      ).toEqual(['image', 'file', 'paragraph']),
    );
    expect(editor.state.doc.child(1).attrs).toMatchObject({
      name: 'talk.mp3',
      type: 'audio/mpeg',
    });
  });

  it('stores dropped files where they land', async () => {
    const uploadFile = vi.fn(async () => ({
      src: SRC,
      type: 'application/pdf',
      size: 5,
    }));
    const { editor } = setup({ uploadFile });
    editor.commands.setContent('<p>above</p>');
    const data = new DataTransfer();
    data.items.add(
      new File(['%PDF-'], 'deck.pdf', { type: 'application/pdf' }),
    );
    const { view } = editor;
    const drop = new Event('drop') as DragEvent;
    Object.assign(drop, { dataTransfer: data, clientX: 0, clientY: 0 });
    const handled = view.someProp('handleDrop', (onDrop) =>
      onDrop(view, drop, Slice.empty, false),
    );
    expect(handled).toBe(true);
    await vi.waitFor(() =>
      expect(
        editor.state.doc.content.content.map((node) => node.type.name),
      ).toContain('file'),
    );
    expect(editor.getText()).toContain('above');
    // Moving a block inside the page is not a drop of files.
    expect(
      view.someProp('handleDrop', (onDrop) =>
        onDrop(view, drop, Slice.empty, true),
      ),
    ).toBeFalsy();
  });

  it('sends images it cannot show as images to the file store', async () => {
    const uploadImage = vi.fn(async () => SRC);
    const uploadFile = vi.fn(async (file: File) => ({
      src: SRC,
      // The host knows a PNG by its bytes, whatever the browser called it.
      type: file.name.endsWith('.png')
        ? 'image/png'
        : 'application/octet-stream',
      size: 3,
    }));
    const { editor } = setup({ uploadImage, uploadFile });
    const data = new DataTransfer();
    data.items.add(new File(['<svg>'], 'logo.svg', { type: 'image/svg+xml' }));
    data.items.add(new File(['x'], 'shot.png', { type: '' }));
    const { view } = editor;
    view.someProp('handlePaste', (paste) =>
      paste(view, { clipboardData: data } as ClipboardEvent, Slice.empty),
    );
    await vi.waitFor(() => expect(uploadFile).toHaveBeenCalledTimes(2));
    await vi.waitFor(() =>
      expect(
        editor.state.doc.content.content.map((node) => node.type.name),
      ).toEqual(['file', 'image', 'paragraph']),
    );
    expect(uploadImage).not.toHaveBeenCalled();
  });

  it('keeps sizes and names it is handed within bounds', () => {
    const { editor } = setup();
    editor.commands.setContent(
      fileHtml({
        'data-file': SRC,
        'data-size': '1e308',
        'data-name': 'n'.repeat(400),
      }),
    );
    const attrs = editor.state.doc.firstChild!.attrs;
    expect(attrs.size).toBe(0);
    expect((attrs.name as string).length).toBe(255);
  });

  it('leaves other files alone when the app takes only images', () => {
    const { editor } = setup({ uploadImage: async () => SRC });
    const data = new DataTransfer();
    data.items.add(new File(['%PDF-'], 'a.pdf', { type: 'application/pdf' }));
    const { view } = editor;
    const handled = view.someProp('handlePaste', (paste) =>
      paste(view, { clipboardData: data } as ClipboardEvent, Slice.empty),
    );
    expect(handled).toBeFalsy();
  });
});

describe('fileTypeLabel', () => {
  it('names the kind, or the extension for other files', () => {
    expect(fileTypeLabel({ name: 'a', type: 'video/webm' })).toBe('Video');
    expect(fileTypeLabel({ name: 'Notes.docx', type: '' })).toBe('DOCX');
    expect(fileTypeLabel({ name: 'README', type: '' })).toBe('File');
    expect(fileTypeLabel({ name: '.env', type: '' })).toBe('File');
    expect(fileTypeLabel({ name: 'a.<script>', type: '' })).toBe('File');
  });
});
