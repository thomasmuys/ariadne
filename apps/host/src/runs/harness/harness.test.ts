import { describe, expect, it } from 'vitest';
import { startedNote } from './harness.ts';

describe('startedNote', () => {
  it('names the version and the model the agent says it uses', () => {
    expect(startedNote('Codex', '0.1', 'gpt-6.2-sol')).toBe(
      'Codex 0.1 started with gpt-6.2-sol.',
    );
    expect(startedNote('Codex', undefined, undefined)).toBe('Codex started.');
    expect(startedNote('Claude Code', '2', 'claude-opus-5-5[1m]')).toBe(
      'Claude Code 2 started with claude-opus-5-5[1m].',
    );
  });

  it('leaves out a model that is not a model name', () => {
    expect(startedNote('Claude Code', '2', 'x\n'.repeat(500))).toBe(
      'Claude Code 2 started.',
    );
    expect(startedNote('Claude Code', '2', '[1m]')).toBe(
      'Claude Code 2 started.',
    );
    expect(startedNote('Claude Code', '2', { name: 'opus' })).toBe(
      'Claude Code 2 started.',
    );
  });
});
