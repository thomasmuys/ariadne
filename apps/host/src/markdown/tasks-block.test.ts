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
import type { LabelNames } from './tasks-block.ts';
import { toMarkdown } from './write.ts';
import { typicalMs } from '../../../../test-fixtures/timing.ts';

const EPIC = '6f1d1f8e-2a4b-4c3d-9e8f-0a1b2c3d4e5f';
const PROJECT = '0b9c8d7e-6f5a-4b3c-8d2e-1f0a9b8c7d6e';
const schema = getSchema([StarterKit, TasksBlock]);

const BUG = '3a2b1c0d-9e8f-4a7b-8c6d-5e4f3a2b1c0d';
const FIRST = '7d6c5b4a-3f2e-4d1c-8b0a-9f8e7d6c5b4a';
const ODD = '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b';

/** Labels as the host knows them, names folded as the task store folds them. */
function labelsOf(names: Record<string, string>): LabelNames {
  const fold = (name: string) => name.replace(/\s+/g, ' ').trim().toLowerCase();
  return {
    idOf: (name) =>
      Object.entries(names).find(([, n]) => fold(n) === fold(name))?.[0],
    nameOf: (id) => names[id],
  };
}

const labels = labelsOf({ [BUG]: 'Bug', [FIRST]: 'Good first issue' });

function pageFrom(markdown: string, names?: LabelNames): Y.Doc {
  const doc = new Y.Doc();
  doc
    .getXmlFragment('content')
    .insert(0, fromMarkdown(markdown, { labels: names }));
  return doc;
}

/** The first block's label filter, or its type when it is not a block. */
function labelOf(doc: Y.Doc): unknown {
  const block = doc.getXmlFragment('content').get(0) as Y.XmlElement;
  return block.nodeName === 'tasksBlock'
    ? block.getAttribute('label')
    : block.nodeName;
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

  it('reads a label by name, ignoring case, and writes it back by name', () => {
    const doc = pageFrom(
      `[Task list](ariadne:tasks?project=${PROJECT}&status=open&label=bug)`,
      labels,
    );
    expect(editorJson(doc).content[0]).toEqual({
      type: 'tasksBlock',
      attrs: {
        layout: 'list',
        project: PROJECT,
        status: 'open',
        label: BUG,
        epic: 'any',
      },
    });
    const written = toMarkdown(doc, { labels });
    expect(written).toBe(
      `[Task list](ariadne:tasks?project=${PROJECT}&status=open&label=Bug)`,
    );
    expect(labelOf(pageFrom(written, labels))).toBe(BUG);
  });

  it('reads a name with spaces, however it is encoded', () => {
    for (const query of [
      'label=Good+first+issue',
      'label=Good%20first%20issue',
      'label=good%20first++issue',
    ]) {
      expect(
        labelOf(pageFrom(`[Task list](ariadne:tasks?${query})`, labels)),
      ).toBe(FIRST);
    }
    const doc = pageFrom(`[Task list](ariadne:tasks?label=${FIRST})`, labels);
    expect(toMarkdown(doc, { labels })).toBe(
      '[Task list](ariadne:tasks?label=Good+first+issue)',
    );
    // A `+` in a name is written encoded, so it reads back as itself.
    const cpp = labelsOf({ [ODD]: 'C++' });
    const written = toMarkdown(
      pageFrom(`[Task list](ariadne:tasks?label=${ODD})`),
      { labels: cpp },
    );
    expect(written).toBe('[Task list](ariadne:tasks?label=C%2B%2B)');
    expect(labelOf(pageFrom(written, cpp))).toBe(ODD);
  });

  it('keeps a link naming more than one label as text', () => {
    for (const query of [
      'label=Bug&label=Good+first+issue',
      `label=${BUG}&label=Bug`,
      'label=Bug&label=bug',
    ]) {
      expect(labelOf(pageFrom(`[x](ariadne:tasks?${query})`, labels))).toBe(
        'paragraph',
      );
    }
  });

  it('keeps a label given by id, none, or a name it does not know', () => {
    expect(labelOf(pageFrom(`[x](ariadne:tasks?label=${BUG})`, labels))).toBe(
      BUG,
    );
    expect(labelOf(pageFrom('[x](ariadne:tasks?label=none)', labels))).toBe(
      'none',
    );
    expect(labelOf(pageFrom('[x](ariadne:tasks?label=Feature)', labels))).toBe(
      'paragraph',
    );
    // Without the host's labels a name cannot be read.
    expect(labelOf(pageFrom('[x](ariadne:tasks?label=Bug)'))).toBe('paragraph');
  });

  it('writes the id for a deleted label, or one named like a filter value', () => {
    const odd = labelsOf({ [BUG]: 'none', [FIRST]: PROJECT, [ODD]: 'any' });
    for (const id of [BUG, FIRST, ODD, EPIC]) {
      const doc = pageFrom(`[Task list](ariadne:tasks?label=${id})`);
      const written = toMarkdown(doc, { labels: odd });
      expect(written).toBe(`[Task list](ariadne:tasks?label=${id})`);
      expect(labelOf(pageFrom(written, odd))).toBe(id);
    }
    const none = pageFrom('[Task list](ariadne:tasks?label=none)');
    expect(toMarkdown(none, { labels: odd })).toBe(
      '[Task list](ariadne:tasks?label=none)',
    );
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
    expect(
      typicalMs(() => {
        pageFrom(line);
      }),
    ).toBeLessThan(1000);
  });
});
