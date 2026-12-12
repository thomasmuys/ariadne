import type {
  DatabaseFilter,
  FilterCondition,
  FilterValue,
} from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { filterProblem, operatorsFor } from './operators.ts';
import { queryRows } from './query.ts';
import { AUTHOR, P, TABLE, titles } from './test-fixtures/table.ts';

const NOW = '2026-12-11';

const only = (condition: FilterCondition): DatabaseFilter => ({
  join: 'and',
  items: [condition],
});

function kept(property: string, operator: string, value?: FilterValue) {
  const condition = { property, operator, value } as FilterCondition;
  return titles(queryRows(TABLE, { filter: only(condition) }, { now: NOW }));
}

// Each case: property, operator, value, and the books it keeps, worked out
// by hand from test-fixtures/table.ts (Dune, Essais, odes and a blank one).
const CASES: [string, string, FilterValue | undefined, string[]][] = [
  ['title', 'is', 'DUNE', ['Dune']],
  [P.authors.id, 'contains', AUTHOR.michel, ['Essais']],
  [P.authors.id, 'does_not_contain', AUTHOR.frank, ['odes', '  ']],
  [P.authors.id, 'is_empty', undefined, ['odes', '  ']],
  [P.authors.id, 'is_not_empty', undefined, ['Dune', 'Essais']],
  [P.who.id, 'contains', 'me', ['Dune', 'Essais']],
  [P.who.id, 'does_not_contain', 'me', ['odes', '  ']],
  [P.who.id, 'is_empty', undefined, ['  ']],
  [P.who.id, 'is_not_empty', undefined, ['Dune', 'Essais', 'odes']],
  ['title', 'is_not', 'dune', ['Essais', 'odes', '  ']],
  ['title', 'contains', 'S', ['Essais', 'odes']],
  ['title', 'does_not_contain', 's', ['Dune', '  ']],
  ['title', 'starts_with', 'o', ['odes']],
  ['title', 'ends_with', 'ne', ['Dune']],
  ['title', 'is_empty', undefined, ['  ']],
  ['title', 'is_not_empty', undefined, ['Dune', 'Essais', 'odes']],
  [P.notes.id, 'contains', 'spice', ['Dune']],
  [P.notes.id, 'is_empty', undefined, ['odes', '  ']],
  [P.link.id, 'contains', 'example.com/', ['Dune']],
  [P.mail.id, 'ends_with', '@EXAMPLE.COM', ['Dune']],
  [P.phone.id, 'starts_with', '+32', ['Dune']],
  [P.phone.id, 'is_not_empty', undefined, ['Dune']],
  [P.pages.id, 'is', 412, ['Dune']],
  [P.pages.id, 'is_not', 412, ['Essais', 'odes', '  ']],
  [P.pages.id, 'greater_than', 412, ['Essais']],
  [P.pages.id, 'less_than', 412, ['odes']],
  [P.pages.id, 'at_least', 412, ['Dune', 'Essais']],
  [P.pages.id, 'at_most', 412, ['Dune', 'odes']],
  [P.price.id, 'is_empty', undefined, ['Essais', '  ']],
  [P.price.id, 'is_not_empty', undefined, ['Dune', 'odes']],
  [P.id.id, 'greater_than', 2, ['odes', '  ']],
  [P.genre.id, 'is', 'novel', ['Dune']],
  [P.genre.id, 'is_not', 'novel', ['Essais', 'odes', '  ']],
  [P.genre.id, 'is_empty', undefined, ['  ']],
  [P.genre.id, 'is_not_empty', undefined, ['Dune', 'Essais', 'odes']],
  [P.stage.id, 'is', 'reading', ['Essais']],
  [P.stage.id, 'is_not_empty', undefined, ['Dune', 'Essais']],
  [P.tags.id, 'contains', 'long', ['Dune', 'Essais']],
  [P.tags.id, 'does_not_contain', 'gift', ['Essais', 'odes', '  ']],
  [P.tags.id, 'is_empty', undefined, ['odes', '  ']],
  [P.tags.id, 'is_not_empty', undefined, ['Dune', 'Essais']],
  [P.owned.id, 'is', true, ['Dune']],
  [P.owned.id, 'is', false, ['Essais', 'odes', '  ']],
  // Dune was read from the 1st to the 5th, Essais on the 10th at 9:30.
  [P.read.id, 'is', '2026-12-03', ['Dune']],
  [P.read.id, 'is', 'yesterday', ['Essais']],
  [P.read.id, 'before', '2026-12-10', ['Dune']],
  [P.read.id, 'after', '2026-12-01', ['Essais']],
  [P.read.id, 'on_or_before', '2026-12-10', ['Dune', 'Essais']],
  [P.read.id, 'on_or_after', '2026-12-01', ['Dune', 'Essais']],
  [P.read.id, 'on_or_after', 'one_week_ago', ['Essais']],
  [P.read.id, 'is_within', 'past_week', ['Essais']],
  [P.read.id, 'is_within', 'past_month', ['Dune', 'Essais']],
  [P.read.id, 'is_within', 'next_week', []],
  [P.read.id, 'is_empty', undefined, ['odes', '  ']],
  [P.read.id, 'is_not_empty', undefined, ['Dune', 'Essais']],
  // Made on the 1st to the 4th at local noon, changed on the 11th to 14th.
  [P.created.id, 'is', '2026-12-02', ['Essais']],
  [P.created.id, 'before', '2026-12-03', ['Dune', 'Essais']],
  [P.edited.id, 'on_or_after', 'tomorrow', ['Essais', 'odes', '  ']],
  [P.edited.id, 'is_within', 'next_week', ['Dune', 'Essais', 'odes', '  ']],
  [P.createdBy.id, 'is', 'ai', ['Essais']],
  [P.createdBy.id, 'is_not', 'ai', ['Dune', 'odes', '  ']],
  [P.editedBy.id, 'is', 'agent', ['Essais']],
];

describe('filters', () => {
  it.each(CASES)('%s %s %s', (property, operator, value, expected) => {
    expect(kept(property, operator, value)).toEqual(expected);
  });

  it('has a case for every operator of every type', () => {
    const tried = new Set(
      CASES.map(([property, operator]) => {
        const type =
          Object.values(P).find((p) => p.id === property)?.type ?? 'text';
        return `${type} ${operator}`;
      }),
    );
    const types = [...new Set(Object.values(P).map((p) => p.type))];
    const missing = types.flatMap((type) =>
      operatorsFor(type)
        .map((operator) => `${type} ${operator}`)
        .filter((pair) => !tried.has(pair)),
    );
    // Types of one kind share their rules; one of each kind is tried in full.
    const sameRules =
      /^(url|email|phone|id|status|editedTime|createdTime|editedBy) /;
    expect(missing.filter((pair) => !sameRules.test(pair))).toEqual([]);
  });

  it('joins conditions with and, or and groups two levels deep', () => {
    const long = {
      property: P.tags.id,
      operator: 'contains',
      value: 'long',
    } as const;
    const poems = {
      property: P.genre.id,
      operator: 'is',
      value: 'poems',
    } as const;
    const owned = {
      property: P.owned.id,
      operator: 'is',
      value: true,
    } as const;
    const query = (filter: DatabaseFilter) =>
      titles(queryRows(TABLE, { filter }, { now: NOW }));
    expect(query({ join: 'and', items: [long, owned] })).toEqual(['Dune']);
    expect(query({ join: 'or', items: [long, poems] })).toEqual([
      'Dune',
      'Essais',
      'odes',
    ]);
    // Owned, or a long book that is not owned: Dune, then Essais.
    expect(
      query({
        join: 'or',
        items: [
          owned,
          {
            join: 'and',
            conditions: [long, { ...owned, value: false }],
          },
        ],
      }),
    ).toEqual(['Dune', 'Essais']);
    // A group with nothing in it yet keeps nothing out.
    expect(
      query({ join: 'or', items: [poems, { join: 'and', conditions: [] }] }),
    ).toEqual(['odes']);
    expect(query({ join: 'and', items: [] })).toHaveLength(4);
  });

  it('lets every row through a condition on a property deleted since', () => {
    expect(
      kept('20000000-0000-4000-8000-000000000000', 'is_empty'),
    ).toHaveLength(4);
  });
});

describe('filter problems', () => {
  const problem = (condition: Partial<FilterCondition>) =>
    filterProblem(
      TABLE.properties,
      only({ property: 'title', operator: 'is', ...condition }),
      NOW,
    );

  it('accepts a filter it can apply', () => {
    expect(problem({ value: 'Dune' })).toBeUndefined();
    expect(
      problem({
        property: P.read.id,
        operator: 'is_within',
        value: 'past_year',
      }),
    ).toBeUndefined();
    expect(
      problem({ property: P.genre.id, operator: 'is_empty' }),
    ).toBeUndefined();
  });

  it('says why it cannot apply one', () => {
    expect(problem({ property: 'nope', value: 'x' })).toBe(
      'This database has no property nope.',
    );
    expect(
      problem({ property: P.owned.id, operator: 'contains', value: true }),
    ).toBe("Owned (Checkbox) can't be filtered with contains.");
    expect(problem({ property: P.created.id, operator: 'is_empty' })).toBe(
      "Created (Created time) can't be filtered with is_empty.",
    );
    expect(problem({ value: '  ' })).toBe('Give words to compare Title with.');
    expect(problem({ property: P.pages.id, value: '12' })).toBe(
      'Pages compares with a number.',
    );
    expect(problem({ property: P.genre.id, value: 'Novel' })).toBe(
      'Genre has no such option.',
    );
    expect(problem({ property: P.owned.id, value: 'yes' })).toBe(
      'Owned is ticked or not: compare it with true or false.',
    );
    expect(problem({ property: P.read.id, value: '2026-02-30' })).toBe(
      'Read on compares with a day like 2026-12-31, or today.',
    );
    expect(
      problem({ property: P.read.id, operator: 'is_within', value: 'today' }),
    ).toBe('Read on is within the past or next week, month or year.');
    expect(problem({ property: P.createdBy.id, value: 'me' })).toBe(
      'Created by is user, ai or agent.',
    );
  });

  it('checks the conditions inside groups too', () => {
    expect(
      filterProblem(
        TABLE.properties,
        {
          join: 'or',
          items: [
            {
              join: 'and',
              conditions: [{ property: P.pages.id, operator: 'is' }],
            },
          ],
        },
        NOW,
      ),
    ).toBe('Pages compares with a number.');
  });
});

describe('sorts', () => {
  const sorted = (...sorts: [string, 'ascending' | 'descending'][]) =>
    titles(
      queryRows(TABLE, {
        sorts: sorts.map(([property, direction]) => ({ property, direction })),
      }),
    );

  it('keeps the database’s order without sorts', () => {
    expect(sorted()).toEqual(['Dune', 'Essais', 'odes', '  ']);
  });

  it('sorts words in any case, numbers inside them by value, empties last', () => {
    expect(sorted(['title', 'ascending'])).toEqual([
      'Dune',
      'Essais',
      'odes',
      '  ',
    ]);
    expect(sorted(['title', 'descending'])).toEqual([
      'odes',
      'Essais',
      'Dune',
      '  ',
    ]);
    expect(sorted([P.notes.id, 'descending'])).toEqual([
      'Dune',
      'Essais',
      'odes',
      '  ',
    ]);
  });

  it('sorts numbers by value, empties last either way', () => {
    expect(sorted([P.pages.id, 'ascending'])).toEqual([
      'odes',
      'Dune',
      'Essais',
      '  ',
    ]);
    expect(sorted([P.price.id, 'descending'])).toEqual([
      'Dune',
      'odes',
      'Essais',
      '  ',
    ]);
  });

  it('sorts options in the property’s order', () => {
    expect(sorted([P.genre.id, 'descending'])).toEqual([
      'odes',
      'Essais',
      'Dune',
      '  ',
    ]);
    expect(sorted([P.stage.id, 'ascending'])).toEqual([
      'Essais',
      'Dune',
      'odes',
      '  ',
    ]);
    // By the first option each picks: Gift, then French.
    expect(sorted([P.tags.id, 'ascending'])).toEqual([
      'Dune',
      'Essais',
      'odes',
      '  ',
    ]);
  });

  it('sorts dates, ticks and authors', () => {
    expect(sorted([P.read.id, 'descending'])).toEqual([
      'Essais',
      'Dune',
      'odes',
      '  ',
    ]);
    expect(sorted([P.edited.id, 'descending'])).toEqual([
      '  ',
      'odes',
      'Essais',
      'Dune',
    ]);
    // Unticked is no empty value: it comes first going up.
    expect(sorted([P.owned.id, 'descending'])).toEqual([
      'Dune',
      'Essais',
      'odes',
      '  ',
    ]);
    // Assistant, then You.
    expect(sorted([P.createdBy.id, 'ascending'])).toEqual([
      'Essais',
      'Dune',
      'odes',
      '  ',
    ]);
  });

  it('breaks ties with the next sort, then the database’s order', () => {
    expect(
      sorted([P.owned.id, 'ascending'], [P.pages.id, 'descending']),
    ).toEqual(['Essais', 'odes', '  ', 'Dune']);
    expect(sorted([P.owned.id, 'ascending'])).toEqual([
      'Essais',
      'odes',
      '  ',
      'Dune',
    ]);
  });

  it('skips a sort on a property deleted since', () => {
    expect(
      sorted(['20000000-0000-4000-8000-000000000000', 'descending']),
    ).toEqual(['Dune', 'Essais', 'odes', '  ']);
  });
});

describe('search', () => {
  const found = (search: string) => titles(queryRows(TABLE, { search }));

  it('finds rows with every word in their title or values, in any case', () => {
    expect(found('dune')).toEqual(['Dune']);
    expect(found('LONG french')).toEqual(['Essais']);
    expect(found('poems')).toEqual(['odes']);
    expect(found('BK-3')).toEqual(['odes']);
    expect(found('1,200')).toEqual(['Essais']);
    expect(found('1200')).toEqual(['Essais']);
    expect(found('dune montaigne')).toEqual([]);
    expect(found('   ')).toHaveLength(4);
  });

  it('applies with a filter and sorts', () => {
    expect(
      titles(
        queryRows(TABLE, {
          search: 'long',
          filter: only({ property: P.pages.id, operator: 'is_not_empty' }),
          sorts: [{ property: P.pages.id, direction: 'descending' }],
        }),
      ),
    ).toEqual(['Essais', 'Dune']);
  });
});

describe('relations and people', () => {
  it('sort people by name and relations by how many they link', () => {
    const by = (property: string) =>
      titles(
        queryRows(TABLE, {
          sorts: [{ property, direction: 'ascending' }],
        }),
      );
    // Ann Lee, then You (Dune), then Zoe Ray, You; the empty one last.
    expect(by(P.who.id)).toEqual(['odes', 'Dune', 'Essais', '  ']);
    expect(by(P.authors.id)).toEqual(['Dune', 'Essais', 'odes', '  ']);
  });
});
