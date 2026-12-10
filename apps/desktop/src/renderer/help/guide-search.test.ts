import { describe, expect, it } from 'vitest';
import type { GuidePage } from '../../help/guide.ts';
import { indexGuide, searchGuide } from './guide-search.ts';

const PAGES: GuidePage[] = [
  {
    path: 'use/pages',
    title: 'Pages',
    group: 'Use Ariadne',
    label: 'Pages',
    blocks: [
      { tag: 'h1', id: 'pages', children: ['Pages'] },
      { tag: 'p', children: ['Pages hold your notes.'] },
      { tag: 'h2', id: 'trash', children: ['Trash'] },
      {
        tag: 'p',
        children: [
          'Trashed pages stay ',
          { tag: 'strong', children: ['30 days'] },
          '.',
        ],
      },
    ],
  },
  {
    path: 'reference/shortcuts',
    title: 'Keyboard shortcuts',
    group: 'Reference',
    label: 'Keyboard shortcuts',
    blocks: [
      { tag: 'h1', id: 'keyboard-shortcuts', children: ['Keyboard shortcuts'] },
      { tag: 'h2', id: 'search', children: ['Search'] },
      {
        tag: 'p',
        children: ['Ctrl K opens search; the trash is in the sidebar.'],
      },
    ],
  },
];

describe('guide search', () => {
  const sections = indexGuide(PAGES);

  it('cuts pages at their headings', () => {
    expect(
      sections.map((section) => [
        section.page,
        section.heading,
        section.anchor,
      ]),
    ).toEqual([
      ['use/pages', 'Pages', undefined],
      ['use/pages', 'Trash', 'trash'],
      ['reference/shortcuts', 'Keyboard shortcuts', undefined],
      ['reference/shortcuts', 'Search', 'search'],
    ]);
    expect(sections[1]?.text).toBe('Trashed pages stay 30 days.');
  });

  it('ranks a word in a heading above one in the text', () => {
    const hits = searchGuide(sections, 'trash');
    expect(hits.map((hit) => hit.section.anchor)).toEqual(['trash', 'search']);
  });

  it('needs every word, in any case, found anywhere in a word', () => {
    expect(
      searchGuide(sections, 'TRASH days').map((hit) => hit.section.anchor),
    ).toEqual(['trash']);
    expect(searchGuide(sections, 'short')[0]?.section.page).toBe(
      'reference/shortcuts',
    );
    expect(searchGuide(sections, 'nothing here')).toEqual([]);
    expect(searchGuide(sections, '   ')).toEqual([]);
  });

  it('shows a short piece around the word found', () => {
    const long = indexGuide([
      {
        ...PAGES[0]!,
        blocks: [
          {
            tag: 'p',
            children: [`${'word '.repeat(60)}needle ${'word '.repeat(60)}`],
          },
        ],
      },
    ]);
    const [hit] = searchGuide(long, 'needle');
    expect(hit?.snippet).toContain('needle');
    expect(hit?.snippet.startsWith('…')).toBe(true);
    expect(hit?.snippet.endsWith('…')).toBe(true);
    expect(hit?.snippet.length).toBeLessThan(160);
  });
});
