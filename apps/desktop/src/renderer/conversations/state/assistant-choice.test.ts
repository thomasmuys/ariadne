import { describe, expect, it } from 'vitest';
import { assistantChoiceFrom, assistantValue } from './assistant-choice.ts';

describe('assistant choices as select values', () => {
  it('reads back what it writes', () => {
    for (const choice of [
      { provider: 'claude', model: 'claude-haiku-5-5' },
      { provider: 'local', model: 'qwen3:8b' },
    ] as const)
      expect(assistantChoiceFrom(assistantValue(choice))).toEqual(choice);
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
  });
});
