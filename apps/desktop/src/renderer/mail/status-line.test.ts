import type { MailStatus } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { mailScreen, statusProblem, statusWord } from './status-line.ts';

const account = {
  host: 'imap.example.com',
  port: 993,
  user: 'me@example.com',
  smtp: { host: 'smtp.example.com', port: 465 },
  signIn: 'password' as const,
};
const status = (overrides: Partial<MailStatus>): MailStatus => ({
  account,
  state: 'ready',
  syncedAt: null,
  ...overrides,
});

describe('mailScreen', () => {
  it('asks to connect when there is no account, or the user asks again', () => {
    expect(mailScreen(undefined, false)).toBe('loading');
    expect(mailScreen(status({ account: null, state: 'none' }), false)).toBe(
      'connect',
    );
    expect(mailScreen(status({ state: 'error' }), true)).toBe('connect');
    expect(mailScreen(status({ state: 'locked' }), false)).toBe('inbox');
  });
});

describe('statusWord', () => {
  it('says what the account is doing', () => {
    expect(statusWord(status({ state: 'syncing' }))).toBe('Checking…');
    expect(statusWord(status({ state: 'locked' }))).toBe('Not checked');
    expect(statusWord(status({ state: 'error' }))).toBe('Not checked');
    expect(statusWord(status({ account: null, state: 'none' }))).toBe('');
  });

  it('says when it last checked', () => {
    const now = new Date(2026, 11, 10, 15, 0);
    const syncedAt = new Date(2026, 11, 10, 14, 5).toISOString();
    expect(statusWord(status({ syncedAt }), now)).toMatch(
      /^Checked (14|02).05/,
    );
  });
});

describe('statusProblem', () => {
  it('shows the error only while the account fails', () => {
    expect(statusProblem(status({ state: 'error', error: 'No way in.' }))).toBe(
      'No way in.',
    );
    expect(statusProblem(status({ state: 'ready' }))).toBeUndefined();
  });

  it('explains how to retry a queued read change even when mail still arrives', () => {
    expect(statusProblem(status({ readChangesWaiting: true }))).toMatch(
      /saved here.*Check now/,
    );
  });

  it('asks for the password again when this computer has none', () => {
    expect(statusProblem(status({ state: 'locked' }))).toMatch(/app password/);
    expect(
      statusProblem(
        status({
          state: 'locked',
          account: { ...account, signIn: 'microsoft' },
        }),
      ),
    ).toMatch(/sign in with Microsoft again/);
  });
});
