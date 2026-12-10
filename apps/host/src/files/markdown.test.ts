import { fileUrl, type StoredFile } from '@ariadne/contracts';
import { Callout, FileBlock, Toggle } from '@ariadne/editor';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { yXmlFragmentToProseMirrorRootNode } from '@tiptap/y-tiptap';
import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { fromMarkdown } from '../markdown/parse.ts';
import { toMarkdown } from '../markdown/write.ts';
import type { FileLookup } from './markdown.ts';

const PDF: StoredFile = {
  id: '0b7c3a2e-8f6d-4c1a-9e5b-2d4f6a8c0e1f',
  type: 'application/pdf',
  size: 48_213,
};
const CLIP: StoredFile = {
  id: '5d1e2f3a-4b5c-4d6e-8f70-81a2b3c4d5e6',
  type: 'video/mp4',
  size: 2_000_000,
};
const PNG: StoredFile = {
  id: '7e6d5c4b-3a29-4180-9f7e-6d5c4b3a2918',
  type: 'image/png',
  size: 900,
};
const MISSING = '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d';

const stored: FileLookup = (id) =>
  [PDF, CLIP, PNG].find((file) => file.id === id);

// As the page editor has it, for the blocks these tests make.
const schema = getSchema([StarterKit, FileBlock, Callout, ...Toggle]);

/** Writes Markdown into a page the way an agent would, with the store. */
function pageFrom(markdown: string, files: FileLookup = stored): Y.Doc {
  const doc = new Y.Doc();
  doc.getXmlFragment('content').insert(0, fromMarkdown(markdown, { files }));
  return doc;
}

/** The page as the editor would load it; throws on an invalid document. */
function blocks(doc: Y.Doc) {
  const node = yXmlFragmentToProseMirrorRootNode(
    doc.getXmlFragment('content'),
    schema,
  );
  node.check();
  return (node.toJSON() as { content: unknown[] }).content;
}

const fileBlock = (file: StoredFile, name: string) => ({
  type: 'file',
  attrs: { src: fileUrl(file.id), name, type: file.type, size: file.size },
});

describe('file links in Markdown', () => {
  it('reads a link to a stored file alone in its paragraph as its block', () => {
    const doc = pageFrom(
      [
        `[Q3 \\[final\\] report.pdf](${fileUrl(PDF.id)})`,
        `  [Launch clip](${fileUrl(CLIP.id)})  `,
      ].join('\n\n'),
    );
    expect(blocks(doc)).toEqual([
      fileBlock(PDF, 'Q3 [final] report.pdf'),
      fileBlock(CLIP, 'Launch clip'),
    ]);
  });

  it('gives back the same blocks it wrote', () => {
    const page = new Y.Doc();
    const pdf = new Y.XmlElement('file');
    pdf.setAttribute('src', fileUrl(PDF.id));
    pdf.setAttribute('name', 'Q3 [final] *report*.pdf');
    pdf.setAttribute('type', PDF.type);
    pdf.setAttribute('size', PDF.size as unknown as string);
    const text = new Y.XmlElement('paragraph');
    text.insert(0, [new Y.XmlText('Between the two.')]);
    const clip = new Y.XmlElement('file');
    clip.setAttribute('src', fileUrl(CLIP.id));
    clip.setAttribute('name', '');
    page.getXmlFragment('content').insert(0, [pdf, text, clip]);

    const again = pageFrom(toMarkdown(page));
    expect(blocks(again)).toEqual([
      fileBlock(PDF, 'Q3 [final] *report*.pdf'),
      {
        type: 'paragraph',
        content: [{ type: 'text', text: 'Between the two.' }],
      },
      // The page shows a nameless file as "File", and so does the link.
      fileBlock(CLIP, 'File'),
    ]);
    expect(toMarkdown(again)).toBe(toMarkdown(page));
  });

  it('takes the type and size from the store, never the Markdown', () => {
    const lookup = vi.fn(stored);
    const doc = pageFrom(`[clip.pdf](${fileUrl(CLIP.id)})`, lookup);
    expect(blocks(doc)).toEqual([fileBlock(CLIP, 'clip.pdf')]);
    expect(lookup).toHaveBeenCalledWith(CLIP.id);
  });

  it('leaves a link to a file the store does not have as text', () => {
    const doc = pageFrom(`[Old notes](${fileUrl(MISSING)})`);
    expect(blocks(doc)).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: 'Old notes' }] },
    ]);
  });

  it('places nothing without a store, and nothing from other links', () => {
    const lookup = vi.fn(stored);
    const lines = [
      `![A chart](${fileUrl(PDF.id)})`,
      `See [the report](${fileUrl(PDF.id)}) first.`,
      `[x](ariadne-file://files/${PDF.id}/more)`,
      `[x](ariadne-file://other/${PDF.id})`,
      `[a [b]](${fileUrl(PDF.id)})`,
    ];
    const doc = pageFrom(lines.join('\n\n'), lookup);
    expect(
      blocks(doc).map((block) => (block as { type: string }).type),
    ).toEqual([
      'paragraph',
      'paragraph',
      'paragraph',
      'paragraph',
      'paragraph',
    ]);
    expect(lookup).not.toHaveBeenCalled();

    const without = new Y.Doc();
    without
      .getXmlFragment('content')
      .insert(0, fromMarkdown(`[report.pdf](${fileUrl(PDF.id)})`));
    expect(blocks(without)).toEqual([
      { type: 'paragraph', content: [{ type: 'text', text: 'report.pdf' }] },
    ]);
  });

  it('keeps a long name to what a block holds, on one line', () => {
    const doc = pageFrom(`[${'a'.repeat(400)}\tb](${fileUrl(PDF.id)})`);
    const [block] = blocks(doc) as { attrs: { name: string } }[];
    expect(block!.attrs.name).toBe('a'.repeat(255));
  });

  it('places files inside callouts and toggles, and reads them back', () => {
    const markdown = [
      '> [!NOTE]',
      `> [Q3 report.pdf](${fileUrl(PDF.id)})`,
      '',
      '<details>',
      '<summary>Clips</summary>',
      '',
      `[Launch clip](${fileUrl(CLIP.id)})`,
      '',
      '</details>',
    ].join('\n');
    const doc = pageFrom(markdown);
    const [callout, toggle] = blocks(doc) as {
      content: { content?: unknown[] }[];
    }[];
    expect(callout!.content).toEqual([fileBlock(PDF, 'Q3 report.pdf')]);
    expect(toggle!.content[1]!.content).toEqual([
      fileBlock(CLIP, 'Launch clip'),
    ]);
    expect(toMarkdown(doc)).toBe(markdown);
  });

  it('places a stored image linked as a file as a file block', () => {
    const doc = pageFrom(`[chart.png](${fileUrl(PNG.id)})`);
    expect(blocks(doc)).toEqual([fileBlock(PNG, 'chart.png')]);
  });
});
