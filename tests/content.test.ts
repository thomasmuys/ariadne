import { randomUUID } from 'node:crypto';
import { expect, test } from 'vitest';
import {
  allocateItemId,
  parseItemId,
  encodeItemLink,
  decodeItemLink,
  decodeContentRecord,
  encodeContentItem,
  type ContentItem,
  type ContentRecord,
  type ItemId,
  documentFromPlainText,
} from '../src/service/modules/content/index.ts';
import { newItemId } from '../src/service/modules/content/infrastructure/index.ts';

const id = parseItemId('87ef915e-06fc-4d13-8f50-4c66b724ce74');
const common = {
  id,
  title: 'A shared title',
  createdAt: '2026-09-21T10:00:00.000Z',
  updatedAt: '2026-09-21T10:00:00.000Z',
  payloadVersion: 1 as const,
};
export const items: readonly ContentItem[] = [
  {
    ...common,
    type: 'note',
    payloadVersion: 2,
    payload: { editor: documentFromPlainText('Initial text') },
  },
  { ...common, type: 'project', payload: { description: 'Project context' } },
  { ...common, type: 'game', payload: { description: 'Game context' } },
  {
    ...common,
    type: 'task',
    payload: { description: 'Do something', status: 'open' },
  },
  {
    ...common,
    type: 'media',
    payload: { description: 'An image', mediaKind: 'image' },
  },
  {
    ...common,
    type: 'source',
    payload: { url: 'https://example.org/read?q=1#part' },
  },
  { ...common, type: 'collection', payload: { description: 'Useful items' } },
];
const base: ContentRecord = {
  ...common,
  type: 'source',
  payloadJson: '{"url":"https://example.org"}',
};

test('allocates opaque UUIDv4 IDs with no title, path, project, provider or resource inputs', () => {
  const generated = Array.from({ length: 2000 }, () => newItemId());
  expect(new Set(generated).size).toBe(generated.length);
  expect(generated.every((value) => parseItemId(value) === value)).toBe(true);
  expect(allocateItemId(() => id)).toBe(id);
  expect(() => allocateItemId(() => 'provider:42')).toThrow(
    'Invalid content item ID',
  );
  // Compile-time contract: ordinary strings, including provider/resource keys,
  // are not assignable to item IDs without the checked parsing boundary.
  const ordinaryStringIsItemId: string extends ItemId ? true : false = false;
  expect(ordinaryStringIsItemId).toBe(false);
});

test('durable links have one exact encoding and survive display/organization changes', () => {
  const link = encodeItemLink(id);
  expect(link).toBe('ariadne:item:87ef915e-06fc-4d13-8f50-4c66b724ce74');
  expect(decodeItemLink(link)).toBe(id);
  for (const bad of [
    id,
    `https://example.org/${id}`,
    `${link}/title`,
    `${link}?project=x`,
    `${link}#fragment`,
    link.toUpperCase(),
    `ariadne:item:${encodeURIComponent(id + '/a')}`,
  ])
    expect(() => decodeItemLink(bad)).toThrow();
  for (const bad of [
    '',
    'title',
    'provider:42',
    id.toUpperCase(),
    id.replace('-4d13-', '-1d13-'),
    randomUUID().replace(/-/g, ''),
    null,
  ])
    expect(() => parseItemId(bad)).toThrow('Invalid content item ID');
});

test.each(items)(
  'round trips the $type payload with shared navigation fields',
  (item) => {
    expect(decodeContentRecord(encodeContentItem(item))).toEqual({
      status: 'ready',
      item,
    });
  },
);

test('minimal sources require only common metadata, a title, and a web URL', () => {
  expect(decodeContentRecord(base).status).toBe('ready');
  for (const url of [
    'javascript:alert(1)',
    '/relative',
    'https://',
    'https://user:secret@example.org',
    ' https://example.org',
    'https://example.org/a b',
  ])
    expect(
      decodeContentRecord({ ...base, payloadJson: JSON.stringify({ url }) })
        .status,
    ).toBe('invalid');
});

test('unknown versions and types preserve the exact raw envelope visibly', () => {
  for (const record of [
    { ...base, payloadVersion: 2, payloadJson: '{ "future": [1,2,3] }' },
    { ...base, type: 'future-kind' },
  ]) {
    const before = structuredClone(record);
    const result = decodeContentRecord(record);
    expect(result.status).toBe('unsupported');
    if (result.status !== 'ready') expect(result.record).toBe(record);
    expect(record).toEqual(before);
  }
});

test('invalid known records preserve raw bytes and never coerce or drop unknown fields', () => {
  const invalid: ContentRecord[] = [
    { ...base, id: 'title' },
    { ...base, payloadJson: '{' },
    { ...base, payloadJson: '[]' },
    { ...base, payloadJson: '{"url":"https://example.org","future":true}' },
    { ...base, payloadJson: '{"url":4}' },
    { ...base, createdAt: '2026-02-30T10:00:00.000Z' },
    { ...base, updatedAt: '2026-09-20T10:00:00.000Z' },
    {
      ...base,
      type: 'task',
      payloadJson: '{"description":"x","status":"unknown"}',
    },
    {
      ...base,
      type: 'media',
      payloadJson: '{"description":"x","mediaKind":"unknown"}',
    },
  ];
  for (const record of invalid) {
    const result = decodeContentRecord(record);
    expect(result.status).toBe('invalid');
    if (result.status !== 'ready') expect(result.record).toBe(record);
  }
  expect(() =>
    encodeContentItem({ ...common, type: 'source', payload: { url: 'bad' } }),
  ).toThrow();
});
