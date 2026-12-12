import type { Property } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { orderedProperties, shownProperties } from './columns.ts';

const property = (id: string): Property => ({
  id,
  databaseId: 'db',
  name: id,
  type: 'text',
  options: {},
});
const ALL = ['a', 'b', 'c', 'd'].map(property);
const ids = (list: readonly { id: string }[]) => list.map((p) => p.id);

describe('a view’s columns', () => {
  it('follows the view’s order, then properties added since', () => {
    expect(ids(orderedProperties(ALL, { order: ['c', 'gone', 'a'] }))).toEqual([
      'c',
      'a',
      'b',
      'd',
    ]);
    expect(
      ids(shownProperties(ALL, { order: ['c', 'a'], hidden: ['a', 'd'] })),
    ).toEqual(['c', 'b']);
  });
});
