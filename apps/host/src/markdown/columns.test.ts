import { Callout, Columns, Toggle } from '@ariadne/editor';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import {
  prosemirrorJSONToYXmlFragment,
  yXmlFragmentToProseMirrorRootNode,
} from '@tiptap/y-tiptap';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { fromMarkdown } from './parse.ts';
import { toMarkdown } from './write.ts';

// As the page editor has it, columns and their page document included.
const schema = getSchema([
  StarterKit.configure({ document: false }),
  Callout,
  ...Toggle,
  ...Columns,
]);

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
  return node.toJSON() as {
    content: { type: string; content?: { attrs?: unknown }[] }[];
  };
}

function pageFromJson(json: unknown): Y.Doc {
  const doc = new Y.Doc();
  prosemirrorJSONToYXmlFragment(schema, json, doc.getXmlFragment('content'));
  return doc;
}

const p = (text: string) => ({
  type: 'paragraph',
  content: [{ type: 'text', text }],
});

describe('columns in Markdown', () => {
  it("writes the columns' blocks in order between comments", () => {
    const doc = pageFromJson({
      type: 'doc',
      content: [
        p('Intro'),
        {
          type: 'columnList',
          content: [
            {
              type: 'column',
              content: [
                {
                  type: 'heading',
                  attrs: { level: 2 },
                  content: [{ type: 'text', text: 'Left' }],
                },
                p('one'),
              ],
            },
            { type: 'column', content: [p('two')] },
          ],
        },
        p('After'),
      ],
    });
    expect(toMarkdown(doc)).toBe(
      [
        'Intro',
        '<!-- columns -->',
        '<!-- column -->',
        '## Left\n\none',
        '<!-- column -->',
        'two',
        '<!-- /columns -->',
        'After',
      ].join('\n\n'),
    );
  });

  it('round-trips columns, widths included, into blocks the editor accepts', () => {
    const markdown = [
      '<!-- columns -->',
      '',
      '<!-- column 30% -->',
      '',
      '> [!TIP]',
      '> Short',
      '',
      '<!-- column 70% -->',
      '',
      '- a',
      '- b',
      '',
      '<!-- /columns -->',
      '',
      'Below',
    ].join('\n');
    const doc = pageFrom(markdown);
    const json = editorJson(doc);
    expect(json.content.map((node) => node.type)).toEqual([
      'columnList',
      'paragraph',
    ]);
    expect(json.content[0]!.content!.map((column) => column.attrs)).toEqual([
      { width: 0.3 },
      { width: 0.7 },
    ]);
    expect(toMarkdown(doc)).toBe(markdown.replace(/\n\n+/g, '\n\n'));
  });

  it('reads columns written tightly, without blank lines', () => {
    const doc = pageFrom(
      'Intro\n<!-- columns -->\nleft\n<!-- column -->\nright\n<!-- /columns -->',
    );
    const json = editorJson(doc);
    expect(json.content.map((node) => node.type)).toEqual([
      'paragraph',
      'columnList',
    ]);
    expect(toMarkdown(doc)).toContain('left\n\n<!-- column -->\n\nright');
  });

  it('splits the row evenly unless every column has a width', () => {
    const json = editorJson(
      pageFrom(
        '<!-- columns -->\n<!-- column 40% -->\na\n<!-- column -->\nb\n<!-- /columns -->',
      ),
    );
    expect(json.content[0]!.content!.map((column) => column.attrs)).toEqual([
      { width: null },
      { width: null },
    ]);
  });

  it('splits evenly instead of keeping a column narrower than a tenth', () => {
    const json = editorJson(
      pageFrom(
        '<!-- columns -->\n<!-- column 1% -->\na\n<!-- column 99% -->\nb\n<!-- /columns -->',
      ),
    );
    expect(json.content[0]!.content!.map((column) => column.attrs)).toEqual([
      { width: null },
      { width: null },
    ]);
  });

  it('reads one column as plain blocks, and an unclosed row as text', () => {
    expect(
      editorJson(
        pageFrom('<!-- columns -->\nalone\n<!-- /columns -->'),
      ).content.map((node) => node.type),
    ).toEqual(['paragraph']);
    const unclosed = toMarkdown(pageFrom('<!-- columns -->\n\nleft'));
    expect(unclosed).toBe('\\<!-- columns -->\n\nleft');
    // Written back, the comment stays text.
    expect(toMarkdown(pageFrom(unclosed))).toBe(unclosed);
  });

  it('puts columns past the fifth into the fifth', () => {
    const markdown = [
      '<!-- columns -->',
      ...[1, 2, 3, 4, 5, 6, 7].flatMap((n) =>
        n === 1 ? [`c${n}`] : ['<!-- column -->', `c${n}`],
      ),
      '<!-- /columns -->',
    ].join('\n');
    const json = editorJson(pageFrom(markdown));
    expect(json.content[0]!.content).toHaveLength(5);
    expect(toMarkdown(pageFrom(markdown))).toContain('c5\n\nc6\n\nc7');
  });

  it('ignores markers inside code blocks and keeps columns out of quotes', () => {
    const doc = pageFrom(
      [
        '<!-- columns -->',
        '```',
        '<!-- /columns -->',
        '```',
        '<!-- column -->',
        '> <!-- columns -->',
        '<!-- /columns -->',
      ].join('\n'),
    );
    const json = editorJson(doc);
    expect(json.content.map((node) => node.type)).toEqual(['columnList']);
    expect(toMarkdown(doc)).toContain('```\n<!-- /columns -->\n```');
  });

  it('reads many unclosed rows as text', () => {
    const json = editorJson(pageFrom('<!-- columns -->\n'.repeat(1500)));
    expect(json.content).toHaveLength(1500);
    expect(new Set(json.content.map((node) => node.type))).toEqual(
      new Set(['paragraph']),
    );
  });
});
