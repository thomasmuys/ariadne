import type { RunDiffFile } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { reviewFacts } from './review-facts.ts';

describe('reviewFacts', () => {
  it('counts the changes, names the first files and says how checks went', () => {
    const files: RunDiffFile[] = Array.from({ length: 8 }, (_, at) => ({
      path: `src/file-${at}.ts`,
      added: 10,
      removed: 1,
    }));
    files[1] = { path: 'art/logo.png', added: null, removed: null };
    const facts = reviewFacts({
      summary: 'Added a pause menu.',
      files,
      diff: '',
      truncated: false,
      tests: { command: 'pnpm test', output: 'ok', isError: false },
    });
    expect(facts.changes).toBe('8 files changed, +70 −7');
    expect(facts.files).toHaveLength(6);
    expect(facts.files[0]).toBe('src/file-0.ts +10 −1');
    expect(facts.files[1]).toBe('art/logo.png (binary)');
    expect(facts.more).toBe('and 2 more files');
    expect(facts.checks).toBe('Checks passed: pnpm test');
    expect(facts.checksFailed).toBe(false);
  });

  it('says when nothing changed, checks failed or none ran', () => {
    const base = { summary: null, files: [], diff: '', truncated: false };
    expect(reviewFacts({ ...base, tests: null })).toMatchObject({
      changes: 'No files changed',
      files: [],
      more: undefined,
      checks: 'No checks ran in this run.',
    });
    expect(
      reviewFacts({
        ...base,
        tests: { command: 'npm test', output: '1 failed', isError: true },
      }),
    ).toMatchObject({ checks: 'Checks failed: npm test', checksFailed: true });
  });
});
