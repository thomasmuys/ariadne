import { describe, expect, it } from 'vitest';
import { fixFor, fixLabel, phaseText, statusText } from './clone-text.ts';
import { testClone } from './test-clone.ts';

describe('clone words', () => {
  it('says the step, how far and how fast', () => {
    expect(phaseText(testClone())).toBe('Downloading 37% · 1.2 MiB, 2.0 MiB/s');
    expect(
      phaseText(testClone({ phase: 'lfs', percent: null, detail: '' })),
    ).toBe('Downloading large files');
    expect(
      statusText(testClone({ phase: 'checkout', percent: 30, detail: '' })),
    ).toBe('Cloning game: Writing files 30%');
  });

  it('says how a clone ended', () => {
    expect(
      statusText(testClone({ state: 'done', defaultBranch: 'main' })),
    ).toBe('Cloned game. Its default branch is main.');
    expect(statusText(testClone({ state: 'done' }))).toBe('Cloned game.');
    expect(
      statusText(
        testClone({
          state: 'failed',
          problem: { kind: 'offline', message: 'Can’t reach github.com.' },
        }),
      ),
    ).toBe('Can’t reach github.com.');
  });

  it('offers the fix that fits the failure', () => {
    const clone = testClone();
    expect(fixLabel(fixFor('access'), clone)).toBe('Sign in as Work');
    expect(fixLabel(fixFor('disk-full'), clone)).toBe('Pick another folder');
    expect(fixLabel(fixFor('folder'), clone)).toBe('Pick another folder');
    expect(fixLabel(fixFor('offline'), clone)).toBe('Try again');
    expect(fixFor('project')).toBe('none');
  });
});
