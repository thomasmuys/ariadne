import { describe, expect, it } from 'vitest';
import { systemPrompt } from './prompt.ts';

describe('the assistant’s system prompt', () => {
  const prompt = systemPrompt(new Date('2026-12-12T09:00:00Z'));

  it('looks things up only for questions about the workspace', () => {
    expect(prompt).toContain(
      'When the question is about the workspace, look things up',
    );
    expect(prompt).toContain('write it straight away without searching first');
  });

  it('writes a page in one call and does not repeat it in the reply', () => {
    expect(prompt).toContain('all in one create_page or append_to_page call');
    expect(prompt).toContain('instead of repeating its text');
  });
});
