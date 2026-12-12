import { ArtifactEmbed } from '@ariadne/editor';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import { yXmlFragmentToProseMirrorRootNode } from '@tiptap/y-tiptap';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { fromMarkdown } from '../markdown/parse.ts';
import { toMarkdown } from '../markdown/write.ts';
import { typicalMs } from '../../../../test-fixtures/timing.ts';

const ID = '3f0c5a52-8d0e-4c41-9d55-2b1b0c7d9e10';
const schema = getSchema([StarterKit, ArtifactEmbed]);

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
  return node.toJSON() as { content: unknown[] };
}

describe('artifact embeds in Markdown', () => {
  it('embeds an artifact from a link alone in its paragraph, and writes it back', () => {
    const doc = pageFrom(
      `Try it:\n\n[Damage \\[v2\\] calculator](ariadne:artifact/${ID})`,
    );
    expect(editorJson(doc).content[1]).toEqual({
      type: 'artifactEmbed',
      attrs: { artifactId: ID, title: 'Damage [v2] calculator' },
    });
    expect(toMarkdown(doc)).toBe(
      `Try it:\n\n[Damage \\[v2\\] calculator](ariadne:artifact/${ID})`,
    );
  });

  it('leaves a link inside other text as text', () => {
    const doc = pageFrom(`See [Calc](ariadne:artifact/${ID}) here`);
    expect(toMarkdown(doc)).toBe('See Calc here');
  });

  it('keeps two links on one line, or a bad id, as a paragraph', () => {
    const two = pageFrom(
      `[a](https://example.com) [b](ariadne:artifact/${ID})`,
    );
    expect(editorJson(two).content[0]).toMatchObject({ type: 'paragraph' });
    const bad = pageFrom('[Calc](ariadne:artifact/not-an-id)');
    expect(editorJson(bad).content[0]).toMatchObject({ type: 'paragraph' });
  });

  it('reads a long line of brackets quickly', () => {
    const line = `[${'['.repeat(100_000)}](ariadne:artifact/${ID})`;
    expect(
      typicalMs(() => {
        pageFrom(line);
      }),
    ).toBeLessThan(1000);
  });
});
