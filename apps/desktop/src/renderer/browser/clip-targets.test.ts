import type { Page } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { clippedText, clipTargets, MAX_CLIP_TARGETS } from './clip-targets.ts';

const page = (
  id: string,
  title: string,
  updatedAt: string,
  more: Partial<Page> = {},
): Page => ({
  id,
  title,
  parentId: null,
  projectId: null,
  position: 0,
  isTemplate: false,
  isDatabase: false,
  icon: '',
  updatedAt,
  ...more,
});

const PAGES = [
  page('a', 'Maps research', '2026-12-01T00:00:00.000Z'),
  page('b', 'Reading list', '2026-12-05T00:00:00.000Z'),
  page('c', '', '2026-12-03T00:00:00.000Z'),
  page('t', 'Meeting template', '2026-12-09T00:00:00.000Z', {
    isTemplate: true,
    isDatabase: false,
  }),
];

const ids = (targets: ReturnType<typeof clipTargets>) =>
  targets.map((t) => (t.kind === 'page' ? t.id : `new:${t.title}`));

describe('clipTargets', () => {
  it('lists preferred pages first, then the most recently changed, without templates', () => {
    expect(ids(clipTargets(PAGES, '', [undefined, undefined]))).toEqual([
      'b',
      'c',
      'a',
    ]);
    expect(ids(clipTargets(PAGES, '', ['a', 'c']))).toEqual(['a', 'c', 'b']);
    expect(clipTargets(PAGES, '', [])[1]).toEqual({
      kind: 'page',
      id: 'c',
      title: 'Untitled',
    });
  });

  it('keeps pages with every typed word, then offers a new page', () => {
    expect(ids(clipTargets(PAGES, ' maps  RES ', []))).toEqual([
      'a',
      'new:maps RES',
    ]);
    expect(ids(clipTargets(PAGES, 'Tides', []))).toEqual(['new:Tides']);
  });

  it('offers no new page when one has exactly the typed title', () => {
    expect(ids(clipTargets(PAGES, 'reading list', []))).toEqual(['b']);
  });

  it('lists at most a screenful of pages', () => {
    const many = Array.from({ length: 20 }, (_, i) =>
      page(
        `p${i}`,
        `Page ${i}`,
        `2026-12-01T00:00:${String(i).padStart(2, '0')}.000Z`,
      ),
    );
    expect(clipTargets(many, '', [])).toHaveLength(MAX_CLIP_TARGETS);
  });
});

describe('clippedText', () => {
  it('names what was clipped and where it went', () => {
    expect(clippedText('link', 'Maps', false)).toBe(
      'Saved the link to “Maps”.',
    );
    expect(clippedText('selection', '', false)).toBe(
      'Clipped the selection to “Untitled”.',
    );
    expect(clippedText('article', 'Maps', true)).toBe(
      'Clipped the start of the article to “Maps”. The rest is too long for one clip.',
    );
  });
});
