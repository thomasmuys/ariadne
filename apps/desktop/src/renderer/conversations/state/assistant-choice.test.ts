import { describe, expect, it } from 'vitest';
import { assistantChoiceFrom, assistantValue } from './assistant-choice.ts';

describe('assistant choices as select values', () => {
  it('reads back what it writes', () => {
    for (const choice of [
      { provider: 'claude', model: 'claude-haiku-5-5' },
      { provider: 'codex', model: 'gpt-6.2-sol' },
      { provider: 'codex' },
      { provider: 'gemini' },
      { provider: 'antigravity' },
      { provider: 'copilot' },
      { provider: 'copilot', model: 'claude-sonnet-4.6' },
      { provider: 'local', model: 'qwen3:8b' },
    ] as const)
      expect(assistantChoiceFrom(assistantValue(choice))).toEqual(choice);
  });

  it("keeps Codex's default apart from Claude Code's", () => {
    expect(assistantValue({ provider: 'codex' })).toBe('codex:');
    expect(assistantChoiceFrom('codex:')).toEqual({ provider: 'codex' });
  });

  it("treats Claude Code's default as no choice", () => {
    expect(assistantValue(undefined)).toBe('');
    expect(assistantValue({ provider: 'claude' })).toBe('');
    expect(assistantChoiceFrom('')).toBeUndefined();
  });

  it('refuses values that are no choice', () => {
    expect(assistantChoiceFrom('mistral:large')).toBeUndefined();
    expect(assistantChoiceFrom('local:')).toBeUndefined();
    expect(assistantChoiceFrom('openai:gpt-6.2-sol')).toBeUndefined();
    expect(assistantChoiceFrom('local:../keys')).toBeUndefined();
    expect(assistantChoiceFrom('codex:../keys')).toBeUndefined();
  });

  it('names a connection the user added in place of its tool', () => {
    const work = { provider: 'claude', connection: 'claude-0a1b2c3d' } as const;
    expect(assistantValue(work)).toBe('claude-0a1b2c3d:');
    expect(assistantChoiceFrom('claude-0a1b2c3d:')).toEqual(work);
    expect(assistantChoiceFrom('claude-0a1b2c3d:claude-haiku-5-5')).toEqual({
      ...work,
      model: 'claude-haiku-5-5',
    });
    expect(assistantChoiceFrom('gemini-0a1b2c3d:')).toEqual({
      provider: 'gemini',
      connection: 'gemini-0a1b2c3d',
    });
    expect(assistantChoiceFrom('claude-0a1b2c3d:../keys')).toBeUndefined();
  });
});
