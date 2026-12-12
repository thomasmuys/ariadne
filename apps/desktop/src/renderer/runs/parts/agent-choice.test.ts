// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { listedAs } from './agent-choice.ts';

const listed = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5' },
  { id: 'claude-fable-5-2', label: 'Claude Fable 5.2' },
];

describe('listedAs', () => {
  it('shows a Claude alias saved by an older version as the model it stands for', () => {
    expect(listedAs('opus', listed)).toBe('claude-opus-5-5');
    expect(listedAs('fable', listed)).toBe('claude-fable-5-2');
  });

  it('keeps a listed model, and one the list has no match for', () => {
    expect(listedAs('claude-opus-5-5', listed)).toBe('claude-opus-5-5');
    expect(listedAs('haiku', listed)).toBe('haiku');
    expect(listedAs('gpt-5.4', listed)).toBe('gpt-5.4');
  });
});
