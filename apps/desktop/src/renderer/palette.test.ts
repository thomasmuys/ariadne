import { MATCH_END, MATCH_START, type Page } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { recentPages, snippetParts } from './palette.ts';

describe('snippetParts', () => {
  it('splits matched words from plain text', () => {
    expect(
      snippetParts(`…about ${MATCH_START}weaving${MATCH_END} threads`),
    ).toEqual([
      { text: '…about ', match: false },
      { text: 'weaving', match: true },
      { text: ' threads', match: false },
    ]);
  });

  it('keeps markup as text', () => {
    expect(snippetParts('<img src=x onerror=alert(1)>')).toEqual([
      { text: '<img src=x onerror=alert(1)>', match: false },
    ]);
  });
});

describe('recentPages', () => {
  const page = (id: string, updatedAt: string): Page => ({
    id,
    parentId: null,
    title: id,
    position: 0,
    updatedAt,
  });

  it('lists the most recently edited pages first', () => {
    const pages = [
      page('a', '2026-12-01T00:00:00.000Z'),
      page('b', '2026-12-03T00:00:00.000Z'),
      page('c', '2026-12-02T00:00:00.000Z'),
    ];
    expect(recentPages(pages, 2).map((p) => p.id)).toEqual(['b', 'c']);
  });
});
