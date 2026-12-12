import type { Property, RowProperties } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { typicalMs } from '../../../../test-fixtures/timing.ts';
import { readFrontMatter, writeFrontMatter } from './front-matter.ts';

const DB = '00000000-0000-4000-8000-000000000000';

const property = (
  id: string,
  name: string,
  type: Property['type'],
  options: Property['options'] = {},
): Property => ({
  id: `00000000-0000-4000-8000-00000000000${id}`,
  databaseId: DB,
  name,
  type,
  options,
});

const stage = property('1', 'Stage', 'status', {
  choices: [
    { id: 'todo', name: 'Not started', group: 'todo' },
    { id: 'done', name: 'Done: for now', group: 'done' },
  ],
});
const tags = property('2', 'Tags', 'multiSelect', {
  choices: [
    { id: 'a', name: 'Soup' },
    { id: 'b', name: 'Hot, spicy' },
  ],
});
const note = property('3', 'Note', 'text');
const price = property('4', 'Price', 'number', { numberFormat: 'currency' });
const when = property('5', 'When', 'date');
const ready = property('6', 'Ready', 'checkbox');
const id = property('7', 'ID', 'id', { idPrefix: 'R' });
const odd = property('8', 'Odd: name', 'text');
const by = property('9', 'Created by', 'createdBy');

function row(values: RowProperties['values']): RowProperties {
  return {
    databaseId: DB,
    properties: [stage, tags, note, price, when, ready, id, odd, by],
    values,
    createdAt: '2026-12-11T10:00:00.000Z',
    updatedAt: '2026-12-11T10:00:00.000Z',
    createdBy: 'agent',
    editedBy: 'user',
  };
}

describe('front matter', () => {
  it('writes every property, and reads back the same words', () => {
    const written = writeFrontMatter(
      row({
        [stage.id]: 'done',
        [tags.id]: ['a', 'b'],
        [note.id]: '  "Quoted" # not a comment\nsecond line',
        [price.id]: 1234.5,
        [when.id]: { start: '2026-12-11T14:30', end: '2026-12-12T09:00' },
        [ready.id]: true,
        [id.id]: 12,
      }),
    );
    expect(written).toBe(
      [
        '---',
        'Stage: "Done: for now"',
        'Tags: [Soup, "Hot, spicy"]',
        'Note: "  \\"Quoted\\" # not a comment\\nsecond line"',
        'Price: 1234.5',
        'When: 2026-12-11 14:30 → 2026-12-12 09:00',
        'Ready: true',
        'ID: R-12',
        '"Odd: name":',
        'Created by: An agent',
        '---',
        '',
        '',
      ].join('\n'),
    );
    const read = readFrontMatter(`${written}# Soup\n\nBody`);
    expect(read?.body).toBe('\n# Soup\n\nBody');
    expect(Object.fromEntries(read?.fields ?? [])).toEqual({
      Stage: 'Done: for now',
      Tags: ['Soup', 'Hot, spicy'],
      Note: '  "Quoted" # not a comment\nsecond line',
      Price: '1234.5',
      When: '2026-12-11 14:30 → 2026-12-12 09:00',
      Ready: 'true',
      ID: 'R-12',
      'Odd: name': null,
      'Created by': 'An agent',
    });
  });

  it('quotes words YAML would read as nothing or as yes or no', () => {
    const words = {
      ...row({ [note.id]: 'null', [stage.id]: 'todo', [tags.id]: ['a'] }),
      properties: [
        { ...stage, options: { choices: [{ id: 'todo', name: '~' }] } },
        { ...tags, options: { choices: [{ id: 'a', name: 'false' }] } },
        note,
      ],
    };
    const written = writeFrontMatter(words);
    expect(written).toContain('Note: "null"');
    expect(Object.fromEntries(readFrontMatter(written)?.fields ?? [])).toEqual({
      Stage: '~',
      Tags: ['false'],
      Note: 'null',
    });
  });

  it('writes nothing for a database without properties', () => {
    expect(writeFrontMatter({ ...row({}), properties: [] })).toBe('');
  });

  it('reads YAML’s single quotes, comments, blank lines and ~', () => {
    const read = readFrontMatter(
      "---\r\n# a comment\r\nNote: 'It''s fine'\r\n\r\nTags: []\r\nStage: ~\r\n...\r\nText",
    );
    expect(Object.fromEntries(read?.fields ?? [])).toEqual({
      Note: "It's fine",
      Tags: [],
      Stage: null,
    });
    expect(read?.body).toBe('Text');
  });

  it('leaves Markdown alone that only starts with a dividing line', () => {
    expect(readFrontMatter('---\n\nA paragraph\n\n---\n')).toBeUndefined();
    expect(readFrontMatter('---\nStage: Done\n')).toBeUndefined();
    expect(readFrontMatter('# Title\n---\nStage: Done\n---')).toBeUndefined();
    expect(readFrontMatter('---\nNote: "unclosed\n---')).toBeUndefined();
    expect(readFrontMatter('---\nTags: [a, "b\n---')).toBeUndefined();
  });

  it('refuses a name given twice', () => {
    expect(() => readFrontMatter('---\nA: 1\na: 2\nA: 3\n---\n')).toThrow(
      'The front matter names A twice.',
    );
  });

  it('stops at its caps on huge or hostile input', () => {
    const lines = Array.from({ length: 500 }, (_, n) => `Note ${n}: x`);
    const many = `---\n${lines.join('\n')}\n---\n`;
    expect(readFrontMatter(many)).toBeUndefined();
    const long = `---\nNote: "${'\\\\'.repeat(100_000)}"\n---\n`;
    expect(readFrontMatter(long)).toBeUndefined();
    const brackets = `---\nTags: [${'"a",'.repeat(20_000)}]\n---\n`;
    expect(readFrontMatter(brackets)).toBeUndefined();
    expect(
      typicalMs(() => [readFrontMatter(long), readFrontMatter(brackets)]),
    ).toBeLessThan(200);
    // A body past the cap is kept whole.
    const big = readFrontMatter(`---\nNote: x\n---\n${'y'.repeat(100_000)}`);
    expect(big?.body).toHaveLength(100_000);
  });
});
