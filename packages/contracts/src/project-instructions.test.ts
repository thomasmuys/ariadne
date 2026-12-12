import { describe, expect, it } from 'vitest';
import {
  cutInstructions,
  instructionsLevel,
  MAX_INSTRUCTIONS_BYTES,
  saysSomething,
} from './project-instructions.ts';

describe('instructions', () => {
  it('say nothing with headings and blank lines alone', () => {
    expect(saysSomething('')).toBe(false);
    expect(saysSomething('## How to work\n\n#\n   \n### What to avoid')).toBe(
      false,
    );
    expect(saysSomething('## How to work\n\nUse tabs')).toBe(true);
    expect(saysSomething('#hashtag')).toBe(true);
  });

  it('turn long past 8,000 characters and cut past 32 KB', () => {
    expect(instructionsLevel('a'.repeat(8_000))).toBe('ok');
    expect(instructionsLevel('a'.repeat(8_001))).toBe('long');
    // Two bytes a character: cut by bytes, not characters.
    expect(instructionsLevel('é'.repeat(16_385))).toBe('cut');
  });

  it('cut at a character’s end, never inside one', () => {
    expect(cutInstructions('short')).toEqual({ text: 'short', cut: false });
    const { text, cut } = cutInstructions(`a${'€'.repeat(20_000)}`);
    expect(cut).toBe(true);
    const bytes = new TextEncoder().encode(text).length;
    expect(bytes).toBeLessThanOrEqual(MAX_INSTRUCTIONS_BYTES);
    expect(bytes).toBeGreaterThan(MAX_INSTRUCTIONS_BYTES - 3);
    expect(text.endsWith('€')).toBe(true);
  });
});
