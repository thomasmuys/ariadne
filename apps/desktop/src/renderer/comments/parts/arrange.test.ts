import type { CommentThread } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { inPageOrder, newestFromOthers, when, withThread } from './arrange.ts';

const AT = '2026-12-11T10:00:00.000Z';

const thread = (
  id: string,
  more: Partial<CommentThread> = {},
): CommentThread => ({
  id,
  pageId: 'page',
  quote: id,
  resolvedAt: null,
  comments: [{ id: `${id}-1`, author: 'user', body: id, createdAt: AT }],
  ...more,
});

describe('inPageOrder', () => {
  it('orders open threads by passage, gone ones last, resolved ones out', () => {
    const threads = [
      thread('gone'),
      thread('late'),
      thread('done', { resolvedAt: AT }),
      thread('early'),
      thread('also-gone'),
    ];
    const places: Record<string, number> = { early: 3, late: 40, done: 1 };
    expect(inPageOrder(threads, (id) => places[id]).map((t) => t.id)).toEqual([
      'early',
      'late',
      'gone',
      'also-gone',
    ]);
  });
});

describe('withThread', () => {
  it('replaces the thread in its place, or adds a new one at the end', () => {
    const threads = [thread('a'), thread('b')];
    const changed = thread('a', { resolvedAt: AT });
    expect(withThread(threads, changed)).toEqual([changed, threads[1]]);
    expect(withThread(threads, thread('c')).map((t) => t.id)).toEqual([
      'a',
      'b',
      'c',
    ]);
  });
});

describe('newestFromOthers', () => {
  const asked = thread('a');
  const answered = thread('a', {
    comments: [
      ...asked.comments,
      { id: 'a-2', author: 'agent', body: 'First', createdAt: AT },
      { id: 'a-3', author: 'ai', body: 'Second', createdAt: AT },
      { id: 'a-4', author: 'user', body: 'Mine', createdAt: AT },
    ],
  });

  it('finds nothing new on a page’s first load', () => {
    const { newest, seen } = newestFromOthers([answered], undefined);
    expect(newest).toBeUndefined();
    expect([...seen]).toEqual(['a-1', 'a-2', 'a-3', 'a-4']);
  });

  it('finds the last comment someone else added since', () => {
    const { seen } = newestFromOthers([asked], undefined);
    expect(newestFromOthers([answered], seen).newest?.body).toBe('Second');
  });
});

describe('when', () => {
  it('gives the hour today and the day before', () => {
    const now = new Date(2026, 11, 11, 18, 0);
    expect(when(new Date(2026, 11, 11, 9, 5).toISOString(), now)).toMatch(
      /9.05/,
    );
    const earlier = when(new Date(2026, 11, 2, 9, 5).toISOString(), now);
    expect(earlier).toMatch(/\b2\b/);
    expect(earlier).not.toMatch(/05/);
  });
});
