import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import {
  authFromStatus,
  claudeAuth,
  signInFromStatus,
} from './claude-sign-in.ts';

/** What Claude Code 2.1 prints, trimmed to the fields that matter. */
const status = (fields: Record<string, unknown>) =>
  JSON.stringify({ apiProvider: 'firstParty', ...fields });

describe('signInFromStatus', () => {
  it('reads a claude.ai sign-in as signed in', () => {
    expect(
      signInFromStatus(status({ loggedIn: true, authMethod: 'claude.ai' })),
    ).toBe('signedIn');
    expect(
      signInFromStatus(status({ loggedIn: true, authMethod: 'oauth_token' })),
    ).toBe('signedIn');
  });

  it('reads nobody signed in as signed out', () => {
    expect(
      signInFromStatus(status({ loggedIn: false, authMethod: 'none' })),
    ).toBe('signedOut');
  });

  it('tells an API key apart, since runs refuse one', () => {
    expect(
      signInFromStatus(
        status({
          loggedIn: true,
          authMethod: 'api_key',
          apiKeySource: 'ANTHROPIC_API_KEY',
        }),
      ),
    ).toBe('apiKey');
    expect(
      signInFromStatus(
        status({ loggedIn: true, authMethod: 'x', apiKeySource: 'helper' }),
      ),
    ).toBe('apiKey');
  });

  it('says unknown for output it cannot read', () => {
    expect(signInFromStatus('error: unknown command "auth"')).toBe('unknown');
    expect(signInFromStatus('{"loggedIn":"yes"}')).toBe('unknown');
    expect(signInFromStatus('')).toBe('unknown');
  });
});

describe('authFromStatus', () => {
  it('reads when the sign-in ends, where Claude Code says so', () => {
    const signedIn = { loggedIn: true, authMethod: 'claude.ai' };
    expect(
      authFromStatus(
        status({ ...signedIn, loginExpiresAt: '2026-12-20T12:00:00.000Z' }),
      ).endsAt,
    ).toBe('2026-12-20T12:00:00.000Z');
    for (const loginExpiresAt of [null, 1766232000000, 'soon', undefined])
      expect(
        authFromStatus(status({ ...signedIn, loginExpiresAt })).endsAt,
      ).toBeUndefined();
  });

  it('reads the account and plan Claude Code names', () => {
    expect(
      authFromStatus(
        status({
          loggedIn: true,
          authMethod: 'claude.ai',
          email: 'ada@example.com',
          orgName: "Ada's Organization",
          subscriptionType: 'max',
        }),
      ),
    ).toEqual({
      state: 'signedIn',
      account: "ada@example.com · Ada's Organization · Max plan",
    });
  });

  it('leaves the account out when it names none, or a field is no text', () => {
    expect(
      authFromStatus(status({ loggedIn: true, email: null, orgName: 3 })),
    ).toEqual({ state: 'signedIn', account: undefined });
  });

  it('names no account for nobody signed in', () => {
    expect(
      authFromStatus(status({ loggedIn: false, email: 'old@example.com' })),
    ).toEqual({ state: 'signedOut', account: undefined });
  });
});

/** Only the sign-in state of `claudeAuth`'s answer. */
const claudeSignIn = async (
  ...args: Parameters<typeof claudeAuth>
): Promise<string> => (await claudeAuth(...args)).state;

describe('claudeAuth', () => {
  it('says not installed when there is no Claude Code', async () => {
    expect(await claudeSignIn(undefined, {})).toBe('notInstalled');
    expect(await claudeSignIn(join(tmpdir(), 'no-such-claude-here'), {})).toBe(
      'notInstalled',
    );
  });

  describe.skipIf(process.platform === 'win32')('with a stand-in', () => {
    const dir = mkdtempSync(join(tmpdir(), 'claude-sign-in-'));
    afterAll(() => rmSync(dir, { recursive: true, force: true }));

    function standIn(name: string, script: string): string {
      const path = join(dir, name);
      writeFileSync(path, `#!/bin/sh\n${script}\n`);
      chmodSync(path, 0o755);
      return path;
    }

    it('asks `claude auth status --json` and reads its answer', async () => {
      const path = standIn(
        'signed-in',
        `[ "$*" = "auth status --json" ] || exit 2
echo '{"loggedIn":true,"authMethod":"claude.ai"}'`,
      );
      expect(await claudeSignIn(path, {})).toBe('signedIn');
    });

    it('reads the answer when Claude Code exits 1 for signed out', async () => {
      const path = standIn(
        'signed-out',
        `echo '{"loggedIn":false,"authMethod":"none"}'; exit 1`,
      );
      expect(await claudeSignIn(path, {})).toBe('signedOut');
    });

    it('starts it with the environment it is given', async () => {
      const path = standIn(
        'env',
        `[ "$WHO" = "runs" ] && echo '{"loggedIn":true}' || echo '{"loggedIn":false}'`,
      );
      expect(await claudeSignIn(path, { WHO: 'runs' })).toBe('signedIn');
    });

    it('reads the account with the sign-in', async () => {
      const path = standIn(
        'account',
        `echo '{"loggedIn":true,"authMethod":"claude.ai","email":"ada@example.com","subscriptionType":"pro"}'`,
      );
      expect(await claudeAuth(path, {})).toEqual({
        state: 'signedIn',
        account: 'ada@example.com · Pro plan',
      });
    });

    it('says unknown when it prints nothing and fails', async () => {
      const path = standIn('broken', 'exit 3');
      expect(await claudeSignIn(path, {})).toBe('unknown');
    });
  });
});
