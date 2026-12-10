import { describe, expect, it } from 'vitest';
import { mailSummary } from './mail-section.ts';

describe('mailSummary', () => {
  it('names the connected account, or says there is none', () => {
    expect(mailSummary(undefined)).toBe(
      'Mail shows here once Ariadne is connected.',
    );
    expect(mailSummary({ account: null, state: 'none', syncedAt: null })).toBe(
      'No mail account connected.',
    );
    const account = {
      host: 'imap.example.com',
      port: 993,
      user: 'thomas@example.com',
      smtp: null,
      signIn: 'password' as const,
    };
    expect(mailSummary({ account, state: 'ready', syncedAt: null })).toBe(
      'Connected as thomas@example.com.',
    );
    expect(
      mailSummary({
        account,
        state: 'error',
        error: 'The password was refused.',
        syncedAt: null,
      }),
    ).toBe(
      'thomas@example.com needs attention in Mail: The password was refused.',
    );
  });
});
