import { mentionFinder, PAGE_CONTENT_FIELD } from '@ariadne/contracts';
import {
  ConversationLink,
  linkSpot,
  mentionSpot,
  PageLink,
} from '@ariadne/editor';
import { getSchema } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import {
  prosemirrorJSONToYXmlFragment,
  yXmlFragmentToProseMirrorRootNode,
} from '@tiptap/y-tiptap';
import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { linkPassages, mentionsIn } from './passages.ts';

const schema = getSchema([StarterKit, PageLink, ConversationLink]);
const TARGET = '0b7c3a2e-8f6d-4c1a-9e5b-2d4f6a8c0e1f';
const OTHER = '1c8d4b3f-9a7e-4d2b-8f6c-3e5a7b9d1f20';
const CONVERSATION = '2d9e5c40-ab8f-4e3c-9a7d-4f6b8c0e2a31';

const text = (words: string, marks?: { type: string }[]) => ({
  type: 'text',
  text: words,
  ...(marks ? { marks } : {}),
});
const link = (pageId: string) => ({
  type: 'pageLink',
  attrs: { pageId, title: 'Combat' },
});

/** A page as the editor makes it, stored the way the editor stores it. */
function storedPage(): Y.Doc {
  const doc = new Y.Doc();
  prosemirrorJSONToYXmlFragment(
    schema,
    {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            text('Combat first, '),
            link(TARGET),
            text(' then '),
            text('combat', [{ type: 'bold' }]),
            { type: 'hardBreak' },
            text('combat again.'),
          ],
        },
        { type: 'codeBlock', content: [text('combat in code')] },
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [
                {
                  type: 'paragraph',
                  content: [
                    {
                      type: 'conversationLink',
                      attrs: { conversationId: CONVERSATION, title: 'Chat' },
                    },
                    text(' combat '),
                    link(OTHER),
                    link(TARGET),
                  ],
                },
              ],
            },
          ],
        },
        {
          type: 'heading',
          attrs: { level: 2 },
          content: [link(TARGET), text(' Combat')],
        },
      ],
    },
    doc.getXmlFragment(PAGE_CONTENT_FIELD),
  );
  return doc;
}

describe('spots the app finds for the host’s passages', () => {
  it('land on the same mention the host counted', () => {
    const doc = storedPage();
    const find = mentionFinder('Combat')!;
    const mentions = mentionsIn(doc, find);
    const node = yXmlFragmentToProseMirrorRootNode(
      doc.getXmlFragment(PAGE_CONTENT_FIELD),
      schema,
    );
    expect(mentions).toHaveLength(5);
    mentions.forEach((mention, at) => {
      const spot = mentionSpot(node, find, at)!;
      expect(node.textBetween(spot.from, spot.to)).toBe(
        mention.block.text.slice(mention.range.from, mention.range.to),
      );
      expect(node.textBetween(spot.from, spot.to).toLowerCase()).toBe('combat');
    });
    expect(mentionSpot(node, find, 5)).toBeUndefined();
  });

  it('land on the same link the host counted', () => {
    const doc = storedPage();
    const passages = linkPassages(doc).get(TARGET)!;
    expect(passages.map((passage) => passage.at)).toEqual([0, 1, 2]);
    const node = yXmlFragmentToProseMirrorRootNode(
      doc.getXmlFragment(PAGE_CONTENT_FIELD),
      schema,
    );
    for (const { at } of passages) {
      const spot = linkSpot(node, TARGET, at)!;
      expect(node.nodeAt(spot.from)?.attrs.pageId).toBe(TARGET);
    }
    // Links are counted per page they point at.
    expect(linkSpot(node, OTHER, 0)).toBeDefined();
    expect(linkSpot(node, TARGET, 3)).toBeUndefined();
  });
});
