import { DatabaseBlock, PageLink } from '@ariadne/editor';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { yXmlFragmentToProseMirrorRootNode } from '@tiptap/y-tiptap';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { fromMarkdown } from './parse.ts';
import { toMarkdown } from './write.ts';

const DB = '6f1d1f8e-2a4b-4c3d-9e8f-0a1b2c3d4e5f';
const VIEW = '0b9c8d7e-6f5a-4b3c-8d2e-1f0a9b8c7d6e';
const schema = getSchema([StarterKit, PageLink, DatabaseBlock]);

function pageFrom(markdown: string): Y.Doc {
  const doc = new Y.Doc();
  doc.getXmlFragment('content').insert(0, fromMarkdown(markdown));
  return doc;
}

/** The page as the editor loads it; throws on an invalid document. */
function editorJson(doc: Y.Doc) {
  const node = yXmlFragmentToProseMirrorRootNode(
    doc.getXmlFragment('content'),
    schema,
  );
  node.check();
  return node.toJSON() as { content: { type: string; attrs?: unknown }[] };
}

describe('database blocks in Markdown', () => {
  it('reads a link alone in its paragraph as a block the editor loads', () => {
    const doc = pageFrom(
      `Books:\n\n[Reading list](ariadne:database?id=${DB}&view=${VIEW})\n\nAfter`,
    );
    expect(editorJson(doc).content[1]).toEqual({
      type: 'databaseBlock',
      attrs: { databaseId: DB, viewId: VIEW },
    });
  });

  it('writes the block named after its database, and reads it back', () => {
    const titles = new Map([[DB, 'Reading [list]\nof 2026']]);
    for (const view of ['', VIEW]) {
      const href = `ariadne:database?id=${DB}${view ? `&view=${view}` : ''}`;
      const doc = pageFrom(`[Old name](${href})`);
      const markdown = toMarkdown(doc, { titleOf: (id) => titles.get(id) });
      expect(markdown).toBe(`[Reading \\[list\\] of 2026](${href})`);
      expect(editorJson(pageFrom(markdown)).content[0]).toEqual({
        type: 'databaseBlock',
        attrs: { databaseId: DB, viewId: view },
      });
    }
  });

  it('names a database it doesn’t know plainly, and leaves out a block with none', () => {
    const doc = pageFrom(`[x](ariadne:database?id=${DB})`);
    expect(toMarkdown(doc)).toBe(`[Database](ariadne:database?id=${DB})`);
    const empty = new Y.Doc();
    empty
      .getXmlFragment('content')
      .insert(0, [new Y.XmlElement('databaseBlock')]);
    expect(toMarkdown(empty)).toBe('');
  });

  it('keeps as text anything that is not a whole block link', () => {
    for (const line of [
      `See [Reading list](ariadne:database?id=${DB}) here`,
      `[Reading list](ariadne:database?id=${DB}&layout=board)`,
      '[Reading list](ariadne:database?id=not-an-id)',
      `[Reading list](ariadne:database)`,
    ]) {
      expect(editorJson(pageFrom(line)).content[0]?.type).toBe('paragraph');
    }
  });
});
