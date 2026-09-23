import { expect, test } from 'vitest';
import { getSchema } from '@tiptap/core';
import { EditorState } from '@tiptap/pm/state';
import {
  decodeContentRecord,
  documentFromPlainText,
  encodeContentItem,
  parseEditorDocument,
  parseItemId,
  parseAnchorId,
  plainText,
  exportEditorDocument,
  type ContentRecord,
} from '../src/service/modules/content/index.ts';
import {
  documentJSON,
  editorExtensions,
} from '../src/renderer/editor/schema.ts';

const id = parseItemId('87ef915e-06fc-4d13-8f50-4c66b724ce74');
const target = parseItemId('a91fc68e-bd27-4f55-915b-598f4f92aa17');
const anchor = parseAnchorId('bd351285-e8a5-4aa6-924b-516389f78d2d');
const record: ContentRecord = {
  id,
  title: 'Note',
  createdAt: '2026-09-21T10:00:00.000Z',
  updatedAt: '2026-09-21T10:00:00.000Z',
  type: 'note',
  payloadVersion: 2,
  payloadJson: '{}',
};

test('versioned editor JSON round trips through the content codec and real Tiptap schema', () => {
  const editor = parseEditorDocument({
    formatVersion: 1,
    document: {
      type: 'doc',
      content: [
        {
          type: 'heading',
          attrs: { level: 2 },
          content: [{ type: 'text', text: 'Plan' }],
        },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'A ', marks: [{ type: 'bold' }] },
            { type: 'text', text: 'note' },
          ],
        },
        {
          type: 'table',
          content: [
            {
              type: 'tableRow',
              content: [
                {
                  type: 'tableHeader',
                  content: [
                    {
                      type: 'paragraph',
                      content: [{ type: 'text', text: 'Key' }],
                    },
                  ],
                },
                {
                  type: 'tableCell',
                  content: [
                    {
                      type: 'paragraph',
                      content: [{ type: 'text', text: 'Value' }],
                    },
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  });
  const saved = encodeContentItem({
    id,
    title: 'Note',
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    type: 'note',
    payloadVersion: 2,
    payload: { editor },
  });
  const read = decodeContentRecord(saved);
  expect(read.status).toBe('ready');
  if (read.status !== 'ready' || read.item.type !== 'note')
    throw new Error('Missing note');
  expect(read.item.payload.editor).toEqual(editor);
  expect(plainText(read.item.payload.editor)).toBe('Plan\nA note\nKey\tValue');
  expect(exportEditorDocument(editor, 'text')).toBe('Plan\nA note\nKey\tValue');
  expect(
    parseEditorDocument(JSON.parse(exportEditorDocument(editor, 'json'))),
  ).toEqual(editor);
  const schema = getSchema(editorExtensions());
  const tiptapDocument = schema.nodeFromJSON(editor.document);
  tiptapDocument.check();
  const emitted: unknown = tiptapDocument.toJSON();
  expect(
    parseEditorDocument({ formatVersion: 1, document: emitted }).document.type,
  ).toBe('doc');
});

test('accepts a paragraph cleared by ProseMirror without accepting empty structural nodes', () => {
  const schema = getSchema(editorExtensions());
  const typed = schema.nodeFromJSON({
    type: 'doc',
    content: [
      { type: 'paragraph', content: [{ type: 'text', text: 'Hello' }] },
    ],
  });
  const state = EditorState.create({ doc: typed });
  const cleared = documentJSON(state.apply(state.tr.delete(1, 6)).doc);
  expect(cleared).toEqual({
    type: 'doc',
    content: [{ type: 'paragraph' }],
  });
  expect(parseEditorDocument({ formatVersion: 1, document: cleared })).toEqual({
    formatVersion: 1,
    document: { type: 'doc', content: [{ type: 'paragraph', content: [] }] },
  });
  expect(() =>
    parseEditorDocument({
      formatVersion: 1,
      document: { type: 'doc', content: [{ type: 'bulletList' }] },
    }),
  ).toThrow('Invalid editor node content');
});

test('references and anchors retain stable IDs and text extraction is deterministic', () => {
  const editor = parseEditorDocument({
    formatVersion: 1,
    document: {
      type: 'doc',
      content: [
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'See ' },
            {
              type: 'itemReference',
              attrs: { itemId: target, anchorId: anchor, label: 'Research' },
            },
            { type: 'anchor', attrs: { anchorId: anchor } },
          ],
        },
      ],
    },
  });
  expect(editor.document.content?.[0]?.content?.[1]?.attrs?.itemId).toBe(
    target,
  );
  expect(editor.document.content?.[0]?.content?.[1]?.attrs?.anchorId).toBe(
    anchor,
  );
  expect(plainText(editor)).toBe('See Research');
  expect(plainText(documentFromPlainText('One\n\nTwo 😀'))).toBe(
    'One\n\nTwo 😀',
  );
  expect(() =>
    parseEditorDocument({
      ...editor,
      document: {
        type: 'doc',
        content: [
          {
            type: 'itemReference',
            attrs: { itemId: 'title', label: 'Research' },
          },
        ],
      },
    }),
  ).toThrow('Invalid content item ID');
  expect(() => parseAnchorId('title')).toThrow('Invalid editor anchor ID');
  expect(() =>
    parseEditorDocument({
      formatVersion: 1,
      document: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'anchor', attrs: { anchorId: anchor } },
              { type: 'anchor', attrs: { anchorId: anchor } },
            ],
          },
        ],
      },
    }),
  ).toThrow('Duplicate editor anchor ID');
});

test('rejects structures that the current Tiptap schema cannot load', () => {
  const schema = getSchema(editorExtensions());
  const invalid = [
    { type: 'doc', content: [{ type: 'table', content: [] }] },
    {
      type: 'doc',
      content: [
        { type: 'bulletList', content: [{ type: 'listItem', content: [] }] },
      ],
    },
    {
      type: 'doc',
      content: [
        {
          type: 'bulletList',
          content: [
            {
              type: 'listItem',
              content: [{ type: 'heading', attrs: { level: 2 }, content: [] }],
            },
          ],
        },
      ],
    },
  ];
  for (const document of invalid) {
    expect(() => {
      schema.nodeFromJSON(document).check();
    }).toThrow();
    expect(() => parseEditorDocument({ formatVersion: 1, document })).toThrow(
      'Invalid editor node structure',
    );
    expect(
      decodeContentRecord({
        ...record,
        payloadJson: JSON.stringify({ editor: { formatVersion: 1, document } }),
      }).status,
    ).toBe('invalid');
  }
});

test('unknown versions and nodes retain the raw record; malformed known nodes are invalid', () => {
  for (const editor of [
    { formatVersion: 9, document: { type: 'doc', content: [] } },
    {
      formatVersion: 1,
      document: {
        type: 'doc',
        content: [{ type: 'futureWidget', attrs: { data: 1 } }],
      },
    },
  ]) {
    const raw = { ...record, payloadJson: JSON.stringify({ editor }) };
    const result = decodeContentRecord(raw);
    expect(result.status).toBe('unsupported');
    if (result.status !== 'ready') expect(result.record).toBe(raw);
  }
  const invalid = {
    ...record,
    payloadJson: JSON.stringify({
      editor: {
        formatVersion: 1,
        document: {
          type: 'doc',
          content: [{ type: 'heading', attrs: { level: 8 }, content: [] }],
        },
      },
    }),
  };
  expect(decodeContentRecord(invalid).status).toBe('invalid');
});
