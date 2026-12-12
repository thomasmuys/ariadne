import { describe, expect, it } from 'vitest';
import {
  blocksRetry,
  CLAUDE_PROBLEM_TEXT,
  claudeApiKeyText,
  signInProblemOf,
} from './sign-in-problems.ts';

describe('sign-in problems', () => {
  it('reads each kind back from the words the host stores', () => {
    expect(signInProblemOf(CLAUDE_PROBLEM_TEXT.signIn)).toBe('signIn');
    expect(signInProblemOf(CLAUDE_PROBLEM_TEXT.account)).toBe('account');
    expect(signInProblemOf(CLAUDE_PROBLEM_TEXT.plan)).toBe('plan');
    expect(signInProblemOf(claudeApiKeyText('apiKeyHelper'))).toBe('apiKey');
  });

  it('reads the words earlier builds stored', () => {
    expect(
      signInProblemOf(
        'Claude Code is not signed in. Run `claude auth login` in a terminal, then reply to try again.',
      ),
    ).toBe('signIn');
    expect(
      signInProblemOf(
        'Your Claude plan does not cover this. Check your subscription, then reply to try again.',
      ),
    ).toBe('plan');
  });

  it('leaves other errors alone', () => {
    expect(signInProblemOf('Stopped.')).toBeUndefined();
    expect(signInProblemOf(null)).toBeUndefined();
    expect(signInProblemOf('Codex is not signed in.')).toBeUndefined();
  });

  it('names Settings, never a terminal command', () => {
    for (const text of [
      ...Object.values(CLAUDE_PROBLEM_TEXT),
      claudeApiKeyText('ANTHROPIC_API_KEY'),
    ])
      expect(text).not.toContain('claude auth login');
    expect(CLAUDE_PROBLEM_TEXT.signIn).toContain(
      'Settings › Assistant and subscriptions',
    );
  });

  it('holds Retry back only where a check can tell it is fixed', () => {
    expect(blocksRetry('signIn')).toBe(true);
    expect(blocksRetry('account')).toBe(false);
    expect(blocksRetry('apiKey')).toBe(true);
    expect(blocksRetry('plan')).toBe(false);
    expect(blocksRetry(undefined)).toBe(false);
  });
});
