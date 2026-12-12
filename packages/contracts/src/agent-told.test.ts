import { describe, expect, it } from 'vitest';
import { instructionsChanged, toldKey, type Told } from './agent-told.ts';

const told = (digest: string | null): Told => ({
  at: '2026-12-12T07:00:00.000Z',
  instructions:
    digest === null
      ? null
      : {
          pageId: '7c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f',
          versionId: 1,
          versionAt: '2026-12-12T07:00:00.000Z',
          chars: 10,
          cut: false,
          digest,
        },
  memory: null,
  files: [],
});

describe('instructionsChanged', () => {
  const run = (
    status: string,
    then: string | null,
    dismissed: string | null = null,
  ) => ({
    status,
    told: told(then),
    toldDismissed: dismissed,
  });

  it('offers the new version to working runs only', () => {
    for (const status of ['running', 'waiting', 'cloud'])
      expect(instructionsChanged(run(status, 'a'), 'b')).toBe(true);
    for (const status of ['queued', 'done', 'failed', 'stopped', 'interrupted'])
      expect(instructionsChanged(run(status, 'a'), 'b')).toBe(false);
  });

  it('sees instructions written, removed or unchanged', () => {
    expect(instructionsChanged(run('running', null), 'b')).toBe(true);
    expect(instructionsChanged(run('running', 'a'), null)).toBe(true);
    expect(instructionsChanged(run('running', 'a'), 'a')).toBe(false);
    expect(instructionsChanged(run('running', null), null)).toBe(false);
  });

  it('keeps quiet about a dismissed change until the next one', () => {
    expect(instructionsChanged(run('running', 'a', 'b'), 'b')).toBe(false);
    expect(instructionsChanged(run('running', 'a', 'b'), 'c')).toBe(true);
    expect(instructionsChanged(run('running', 'a', toldKey(null)), null)).toBe(
      false,
    );
  });

  it('says nothing for runs that recorded nothing', () => {
    expect(
      instructionsChanged(
        { status: 'running', told: null, toldDismissed: null },
        'b',
      ),
    ).toBe(false);
  });
});
