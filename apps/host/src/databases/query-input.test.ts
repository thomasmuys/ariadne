import type { Property } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { resolveQuery } from './query-input.ts';

const DB = '00000000-0000-4000-8000-000000000000';
const property = (n: number, name: string, extra: Partial<Property>) => ({
  id: `00000000-0000-4000-8000-00000000000${n}`,
  databaseId: DB,
  name,
  type: 'text' as const,
  options: {},
  ...extra,
});
const PROPERTIES: Property[] = [
  property(1, 'ID', { type: 'id', options: { idPrefix: 'BK' } }),
  property(2, 'Owned', { type: 'checkbox' }),
  property(3, 'Made by', { type: 'createdBy' }),
  property(4, 'Genre', {
    type: 'select',
    options: { choices: [{ id: 'novel', name: 'Novel' }] },
  }),
];
const [id, owned, madeBy, genre] = PROPERTIES.map((p) => p.id);

describe('a query as an agent names it', () => {
  it('turns names into ids and words into the values filters compare', () => {
    const query = resolveQuery(
      PROPERTIES,
      {
        filter: {
          join: 'or',
          items: [
            { property: 'id', operator: 'at_least', value: 'BK-12' },
            { property: 'owned', operator: 'is', value: 'true' },
            {
              join: 'and',
              conditions: [
                { property: 'Made by', operator: 'is', value: 'Assistant' },
                { property: 'genre', operator: 'is', value: ' novel ' },
                { property: 'Title', operator: 'is_empty' },
              ],
            },
          ],
        },
        sorts: [{ property: 'TITLE' }],
        search: 'dune',
      },
      '2026-12-11',
    );
    expect(query).toEqual({
      filter: {
        join: 'or',
        items: [
          { property: id, operator: 'at_least', value: 12 },
          { property: owned, operator: 'is', value: true },
          {
            join: 'and',
            conditions: [
              { property: madeBy, operator: 'is', value: 'ai' },
              { property: genre, operator: 'is', value: 'novel' },
              { property: 'title', operator: 'is_empty' },
            ],
          },
        ],
      },
      sorts: [{ property: 'title', direction: 'ascending' }],
      search: 'dune',
    });
  });

  it('refuses what the rules refuse, in words', () => {
    expect(() =>
      resolveQuery(
        PROPERTIES,
        {
          filter: {
            join: 'and',
            items: [{ property: 'Owned', operator: 'is', value: 'maybe' }],
          },
        },
        '2026-12-11',
      ),
    ).toThrow('Owned is ticked or not: compare it with true or false.');
  });
});
