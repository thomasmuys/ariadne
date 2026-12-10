import { TasksBlock } from '@ariadne/editor';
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

const EPIC = '6f1d1f8e-2a4b-4c3d-9e8f-0a1b2c3d4e5f';
const PROJECT = '0b9c8d7e-6f5a-4b3c-8d2e-1f0a9b8c7d6e';
const schema = getSchema([StarterKit, TasksBlock]);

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

describe('tasks blocks in Markdown', () => {
  it('writes the block the editor made as a link holding its filter', () => {
    const doc = new Y.Doc();
    prosemirrorJSONToYXmlFragment(
      schema,
      {
        type: 'doc',
        content: [
          {
            type: 'tasksBlock',
            attrs: { layout: 'board', status: 'open', epic: EPIC },
          },
        ],
      },
      doc.getXmlFragment('content'),
    );
    expect(toMarkdown(doc)).toBe(
      `[Task board](ariadne:tasks?layout=board&status=open&epic=${EPIC})`,
    );
  });

  it('makes a block from a link alone in its paragraph, and writes it back', () => {
    const markdown = `Open work:\n\n[Task list](ariadne:tasks?project=${PROJECT}&status=open)`;
    const doc = pageFrom(markdown);
    expect(editorJson(doc).content[1]).toEqual({
      type: 'tasksBlock',
      attrs: {
        layout: 'list',
        project: PROJECT,
        status: 'open',
        label: 'any',
        epic: 'any',
      },
    });
    expect(toMarkdown(doc)).toBe(markdown);
  });

  it('takes any label for the link', () => {
    const doc = pageFrom('[Inventory work](ariadne:tasks?status=done)');
    expect(toMarkdown(doc)).toBe('[Task list](ariadne:tasks?status=done)');
  });

  it('keeps a link with text after it, or a filter it cannot read, as text', () => {
    for (const line of [
      '[Task list](ariadne:tasks?status=open) is what (we do)',
      '[Task list](ariadne:tasks?status=later)',
      '[Task list](ariadne:tasks?colour=red)',
      '[Task list](ariadne:tasks?label=bug)',
    ]) {
      const doc = pageFrom(line);
      expect(editorJson(doc).content[0]).toMatchObject({ type: 'paragraph' });
      expect(toMarkdown(doc)).not.toBe('[Task list](ariadne:tasks)');
    }
  });

  it('leaves other links, and one inside text, as text', () => {
    for (const line of [
      'See [list](ariadne:tasks?status=open) here',
      '[list](ariadne:tasksbad)',
      '[T-1 Fix](ariadne:task/6f1d1f8e-2a4b-4c3d-9e8f-0a1b2c3d4e5f)',
    ]) {
      expect(editorJson(pageFrom(line)).content[0]).toMatchObject({
        type: 'paragraph',
      });
    }
  });

  it('reads a long line quickly', () => {
    const line = `[${'['.repeat(100_000)}](ariadne:tasks?${'&'.repeat(100_000)})`;
    const started = performance.now();
    pageFrom(line);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});
