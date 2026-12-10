import { describe, expect, it } from 'vitest';
import { chunkText, meaningHitsText } from './semantic-text.ts';

describe('chunkText', () => {
  it('starts every passage with the title', () => {
    expect(chunkText('Combat', 'Waves of monsters\nBoss fight')).toEqual([
      {
        embed: 'Combat\nWaves of monsters Boss fight',
        text: 'Waves of monsters Boss fight',
      },
    ]);
  });

  it('splits long text into passages of about 60 words', () => {
    const line = Array.from({ length: 150 }, (_, i) => `w${i}`).join(' ');
    const chunks = chunkText('', line);
    expect(chunks.map((c) => c.text.split(' ').length)).toEqual([60, 60, 30]);
  });

  it('keeps lines together where they fit', () => {
    const forty = Array.from({ length: 40 }, () => 'a').join(' ');
    expect(chunkText('', `${forty}\n${forty}`)).toHaveLength(2);
  });

  it('indexes a page with only a title by its title', () => {
    expect(chunkText('Tax return', '')).toEqual([
      { embed: 'Tax return', text: '' },
    ]);
    expect(chunkText('', '   ')).toEqual([]);
  });
});

describe('meaningHitsText', () => {
  it('lists pages and tasks with ids and passages', () => {
    expect(
      meaningHitsText([
        { kind: 'page', id: 'p1', title: '', snippet: 'Waves', score: 0.5 },
        {
          kind: 'task',
          id: 't1',
          key: 'T-2',
          title: 'Spawn',
          snippet: '',
          score: 0.4,
        },
      ]),
    ).toBe('- Page Untitled (id: p1)\n  Waves\n- Task T-2 Spawn (id: t1)');
  });
});
