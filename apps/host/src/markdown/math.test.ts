import { CodeBlock, MathNodes } from '@ariadne/editor';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import {
  prosemirrorJSONToYXmlFragment,
  yXmlFragmentToProseMirrorRootNode,
} from '@tiptap/y-tiptap';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { pageText } from '../search.ts';
import { fromMarkdown } from './parse.ts';
import { toMarkdown } from './write.ts';
import { typicalMs } from '../../../../test-fixtures/timing.ts';

const schema = getSchema([
  StarterKit.configure({ codeBlock: false }),
  CodeBlock,
  ...MathNodes,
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
  return node.toJSON() as { content: { type: string; content?: unknown[] }[] };
}

/** Markdown read and written again, which must not change it further. */
function roundTrip(markdown: string): string {
  const once = toMarkdown(pageFrom(markdown));
  expect(toMarkdown(pageFrom(once))).toBe(once);
  return once;
}

const inline = (latex: string) => ({
  type: 'mathInline',
  attrs: { latex },
});

describe('equations in Markdown', () => {
  it('reads $…$ in a line and $$ blocks, and writes them back as they were', () => {
    const markdown = [
      'Damage is $d = b \\cdot l^2$ per level.',
      '$$\n\\sum_{i=1}^{n} w_i = 1\n$$',
      'Then $\\alpha$.',
    ].join('\n\n');
    const doc = pageFrom(markdown);
    const json = editorJson(doc);
    expect(json.content[0]!.content).toEqual([
      { type: 'text', text: 'Damage is ' },
      inline('d = b \\cdot l^2'),
      { type: 'text', text: ' per level.' },
    ]);
    expect(json.content[1]).toEqual({
      type: 'mathBlock',
      attrs: { latex: '\\sum_{i=1}^{n} w_i = 1' },
    });
    expect(toMarkdown(doc)).toBe(markdown);
  });

  it('reads a block on one line, and an empty one', () => {
    expect(editorJson(pageFrom('$$E = mc^2$$')).content).toEqual([
      { type: 'mathBlock', attrs: { latex: 'E = mc^2' } },
    ]);
    expect(roundTrip('$$\n$$')).toBe('$$\n$$');
  });

  it('keeps several lines of TeX in a block', () => {
    const markdown =
      '$$\n\\begin{aligned}\na &= b \\\\\nc &= d\n\\end{aligned}\n$$';
    expect(roundTrip(markdown)).toBe(markdown);
  });

  it('leaves prices, spaced dollars and escaped dollars as text', () => {
    for (const markdown of [
      'It costs $5 and $10.',
      'From $5-$10 a month',
      'Between $ 3 $ and nothing',
      'A literal \\$x\\$ here',
    ]) {
      const json = editorJson(pageFrom(markdown));
      expect(json.content[0]!.content).toHaveLength(1);
    }
  });

  it('escapes dollars in text, so they read back as text', () => {
    const doc = new Y.Doc();
    prosemirrorJSONToYXmlFragment(
      schema,
      {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [{ type: 'text', text: 'Price: $5, or $x$ as text' }],
          },
        ],
      },
      doc.getXmlFragment('content'),
    );
    const markdown = toMarkdown(doc);
    expect(markdown).toBe('Price: \\$5, or \\$x\\$ as text');
    expect(editorJson(pageFrom(markdown)).content[0]!.content).toEqual([
      { type: 'text', text: 'Price: $5, or $x$ as text' },
    ]);
  });

  it('writes an equation the editor made on one line, its dollars escaped', () => {
    const doc = new Y.Doc();
    prosemirrorJSONToYXmlFragment(
      schema,
      {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: 'a' },
              inline(' x\n+ $y \\$ '),
              inline(''),
            ],
          },
        ],
      },
      doc.getXmlFragment('content'),
    );
    const markdown = toMarkdown(doc);
    expect(markdown).toBe('a$x + \\$y \\$$');
    expect(editorJson(pageFrom(markdown)).content[0]!.content).toEqual([
      { type: 'text', text: 'a' },
      inline('x + \\$y \\$'),
    ]);
  });

  it('reads $$x$$ inside a line as an equation in the line', () => {
    expect(editorJson(pageFrom('so $$x$$ then')).content[0]!.content).toEqual([
      { type: 'text', text: 'so ' },
      inline('x'),
      { type: 'text', text: ' then' },
    ]);
  });

  it('reads two $$…$$ in one line as two equations in it', () => {
    expect(editorJson(pageFrom('$$a$$ and $$b$$')).content[0]!.content).toEqual(
      [inline('a'), { type: 'text', text: ' and ' }, inline('b')],
    );
  });

  it('keeps an equation that a number follows', () => {
    const doc = new Y.Doc();
    prosemirrorJSONToYXmlFragment(
      schema,
      {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [inline('x'), { type: 'text', text: '2 apples' }],
          },
        ],
      },
      doc.getXmlFragment('content'),
    );
    const markdown = toMarkdown(doc);
    expect(editorJson(pageFrom(markdown)).content[0]!.content).toEqual([
      inline('x'),
      { type: 'text', text: '2 apples' },
    ]);
  });

  it('keeps an unclosed $$ as text', () => {
    expect(editorJson(pageFrom('$$\nx^2')).content).toEqual([
      {
        type: 'paragraph',
        content: [{ type: 'text', text: '$$ x^2' }],
      },
    ]);
  });

  it('reads equations inside quotes, lists and code as each expects', () => {
    const json = editorJson(pageFrom('> $$\n> x\n> $$\n\n- item $y$\n\n`$z$`'));
    expect(json.content[0]).toMatchObject({
      type: 'blockquote',
      content: [{ type: 'mathBlock', attrs: { latex: 'x' } }],
    });
    expect(JSON.stringify(json.content[1])).toContain('"latex":"y"');
    expect(JSON.stringify(json.content[2])).not.toContain('mathInline');
  });

  it('reads hostile input quickly', () => {
    expect(
      typicalMs(() => {
        pageFrom(`${'$a '.repeat(1500)}\n\n${'$$\nx\n'.repeat(1200)}`);
        pageFrom(`x ${'$\\'.repeat(2000)}`);
        pageFrom(`$$\n${'x\n'.repeat(50_000)}`);
      }),
    ).toBeLessThan(1000);
  });

  it('keeps inline TeX in its sentence and block TeX on its own line', () => {
    expect(pageText(pageFrom('Rate $p^n$ per year\n\n$$\n\\lambda\n$$'))).toBe(
      'Rate p^n per year\n\\lambda',
    );
  });
});

describe('diagrams in Markdown', () => {
  it('reads and writes a ```mermaid fence as a code block set to Mermaid', () => {
    const markdown = '```mermaid\nflowchart LR\n  A --> B\n```';
    const doc = pageFrom(markdown);
    expect(editorJson(doc).content[0]).toEqual({
      type: 'codeBlock',
      attrs: { language: 'mermaid' },
      content: [{ type: 'text', text: 'flowchart LR\n  A --> B' }],
    });
    expect(toMarkdown(doc)).toBe(markdown);
  });
});
