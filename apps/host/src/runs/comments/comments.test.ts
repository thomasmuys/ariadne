import {
  MAX_RUN_COMMENT_QUOTE_LINES,
  MAX_RUN_PROMPT_CHARS,
} from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { placeLines } from './quote.ts';
import { reviewMessage } from './review-message.ts';

/** A new file of `count` lines, `line 1` to `line N`. */
function newFile(count: number): string {
  const lines = Array.from({ length: count }, (_, i) => `+line ${i + 1}`);
  return ['diff --git a/a.ts b/a.ts', `@@ -0,0 +1,${count} @@`, ...lines].join(
    '\n',
  );
}

describe('placeLines', () => {
  it('keeps the first and last halves of a long range', () => {
    const placed = placeLines(newFile(100), {
      path: 'a.ts',
      from: { side: 'new', line: 1 },
      to: { side: 'new', line: 100 },
    });
    const quoted = placed.quote.split('\n');
    const half = MAX_RUN_COMMENT_QUOTE_LINES / 2;
    expect(quoted).toHaveLength(MAX_RUN_COMMENT_QUOTE_LINES + 1);
    expect(quoted[0]).toBe('+line 1');
    expect(quoted[half]).toBe('… 60 more lines');
    expect(quoted.at(-1)).toBe('+line 100');
    expect(placed.diffIndex).toBe(100);
  });

  it('cuts a very long line short', () => {
    const diff = [
      'diff --git a/a.ts b/a.ts',
      '@@ -0,0 +1 @@',
      `+${'x'.repeat(2_000)}`,
    ].join('\n');
    const line = { side: 'new' as const, line: 1 };
    expect(
      placeLines(diff, { path: 'a.ts', from: line, to: line }).quote,
    ).toHaveLength(400);
  });
});

describe('reviewMessage', () => {
  const comment = {
    path: 'a.ts',
    from: { side: 'new' as const, line: 1 },
    to: { side: 'new' as const, line: 1 },
    quote: '+one',
    text: 'Why?',
  };

  it('is the note alone without comments', () => {
    expect(reviewMessage([], '  Try again  ')).toBe('Try again');
  });

  it('quotes a path that holds backticks', () => {
    expect(reviewMessage([{ ...comment, path: 'odd`name.ts' }], '')).toContain(
      '1. `` odd`name.ts ``, line 1:',
    );
  });

  it('refuses a review longer than a prompt may be', () => {
    const long = { ...comment, text: 'x'.repeat(MAX_RUN_PROMPT_CHARS) };
    expect(() => reviewMessage([long], '')).toThrow(/too long to send/);
  });
});
