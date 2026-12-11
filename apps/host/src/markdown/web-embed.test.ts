import { WebEmbed } from '@ariadne/editor';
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
import { typicalMs } from '../../../../test-fixtures/timing.ts';

const schema = getSchema([StarterKit, WebEmbed]);
const ITCH = 'https://thomas.itch.io/labyrinth';
const ITCH_LINK =
  '[thomas.itch.io](ariadne:web?height=720&url=https%3A%2F%2Fthomas.itch.io%2Flabyrinth)';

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

describe('web embeds in Markdown', () => {
  it('writes the embed the editor made as a link with its address and height', () => {
    const doc = new Y.Doc();
    prosemirrorJSONToYXmlFragment(
      schema,
      {
        type: 'doc',
        content: [{ type: 'webEmbed', attrs: { url: ITCH, height: 720 } }],
      },
      doc.getXmlFragment('content'),
    );
    expect(toMarkdown(doc)).toBe(ITCH_LINK);
  });

  it('makes an embed from a link alone in its paragraph, and writes it back', () => {
    const markdown = `The game:\n\n${ITCH_LINK}`;
    const doc = pageFrom(markdown);
    expect(editorJson(doc).content[1]).toEqual({
      type: 'webEmbed',
      attrs: { url: ITCH, height: 720 },
    });
    expect(toMarkdown(doc)).toBe(markdown);
  });

  it('takes any label, and the default height when none is given', () => {
    const doc = pageFrom(
      '[My game](ariadne:web?url=https%3A%2F%2Fthomas.itch.io%2Flabyrinth)',
    );
    expect(editorJson(doc).content[0]).toEqual({
      type: 'webEmbed',
      attrs: { url: ITCH, height: 480 },
    });
  });

  it('escapes the brackets of an IPv6 host so the link reads back', () => {
    const markdown =
      '[\\[::1\\]](ariadne:web?height=480&url=http%3A%2F%2F%5B%3A%3A1%5D%3A8080%2F)';
    const doc = pageFrom(markdown);
    expect(editorJson(doc).content[0]).toEqual({
      type: 'webEmbed',
      attrs: { url: 'http://[::1]:8080/', height: 480 },
    });
    expect(toMarkdown(doc)).toBe(markdown);
  });

  it('keeps text after the link, other schemes and unknown fields as text', () => {
    for (const line of [
      `${ITCH_LINK} is the game`,
      'See [game](ariadne:web?url=https%3A%2F%2Fa.com) here',
      '[x](ariadne:web?url=file%3A%2F%2F%2Fetc%2Fpasswd)',
      '[x](ariadne:web?url=javascript%3Aalert(1))',
      '[x](ariadne:web?url=https%3A%2F%2Fa.com&title=x)',
      '[x](ariadne:webpage?url=https%3A%2F%2Fa.com)',
      '[x](https://a.com)',
    ]) {
      expect(editorJson(pageFrom(line)).content[0], line).toMatchObject({
        type: 'paragraph',
      });
    }
  });

  it('writes nothing for an embed without a web address', () => {
    const doc = new Y.Doc();
    const element = new Y.XmlElement('webEmbed');
    element.setAttribute('url', 'file:///etc/passwd');
    doc.getXmlFragment('content').insert(0, [element]);
    expect(toMarkdown(doc)).toBe('');
  });

  it('reads a long line quickly', () => {
    const line = `[${'['.repeat(100_000)}](ariadne:web?${'&'.repeat(100_000)})`;
    expect(
      typicalMs(() => {
        pageFrom(line);
      }),
    ).toBeLessThan(1000);
  });
});
