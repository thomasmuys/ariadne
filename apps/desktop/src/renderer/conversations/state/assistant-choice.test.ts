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
});
