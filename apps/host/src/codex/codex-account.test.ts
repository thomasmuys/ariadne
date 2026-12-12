import { describe, expect, it } from 'vitest';
import type { LineChannel } from '../line-rpc.ts';
import { fakeCodex } from '../runs/codex-stand-in.ts';
import {
  codexAccountText,
  readCodexRateLimits,
  readCodexSignIn,
} from './codex-account.ts';

describe('codexAccountText', () => {
  it('names the account and plan', () => {
    expect(
      codexAccountText({
        type: 'chatgpt',
        email: 'ada@example.com',
        planType: 'plus',
      }),
    ).toBe('ada@example.com · Plus plan');
    expect(codexAccountText({ type: 'chatgpt', planType: 'pro' })).toBe(
      'Pro plan',
    );
  });

  it('names nothing it cannot read', () => {
    expect(codexAccountText(null)).toBeUndefined();
    expect(codexAccountText({ type: 'apiKey' })).toBeUndefined();
    expect(codexAccountText('chatgpt')).toBeUndefined();
  });
});

describe('readCodexSignIn', () => {
  it('reads the account without starting a thread, and stops Codex', async () => {
    const codex = fakeCodex(() => {}, {
      account: { type: 'chatgpt', email: 'ada@example.com', planType: 'pro' },
    });
    const read = await readCodexSignIn({ spawn: codex.spawn, env: {} }, 'x');
    expect(read).toEqual({
      read: {
        account: { type: 'chatgpt', email: 'ada@example.com', planType: 'pro' },
        requiresOpenaiAuth: true,
      },
      account: 'ada@example.com · Pro plan',
    });
    expect(codex.sent('account/read')).toEqual([
      { method: 'account/read', params: { refreshToken: false } },
    ]);
    expect(codex.sent('thread/start')).toEqual([]);
    expect(codex.running).toBe(0);
  });

  it('gives up on a Codex that never answers', async () => {
    let killed = false;
    const silent: LineChannel = {
      write: () => {},
      onLine: () => {},
      exited: new Promise(() => {}),
      close: () => {},
      kill: () => {
        killed = true;
      },
    };
    const read = await readCodexSignIn(
      { spawn: () => silent, env: {} },
      'x',
      20,
    );
    expect(read).toEqual({ error: 'Codex did not answer in time.' });
    expect(killed).toBe(true);
  });

  it('says so when Codex stops first', async () => {
    const dead: LineChannel = {
      write: () => {},
      onLine: () => {},
      exited: Promise.resolve({ code: 2, stderr: 'bad' }),
      close: () => {},
      kill: () => {},
    };
    const read = await readCodexSignIn({ spawn: () => dead, env: {} }, 'x');
    expect(read).toEqual({
      error: 'Codex stopped with code 2 before it said how it is signed in.',
    });
  });
});

describe('readCodexRateLimits', () => {
  const rateLimits = {
    rateLimits: {
      limitId: 'codex',
      primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 1 },
      secondary: null,
    },
  };

  it("reads a ChatGPT account's windows without starting a thread", async () => {
    const codex = fakeCodex(() => {}, { rateLimits });
    const read = await readCodexRateLimits(
      { spawn: codex.spawn, env: {} },
      'x',
    );
    expect(read).toEqual({ limits: rateLimits });
    expect(codex.sent('thread/start')).toEqual([]);
    expect(codex.running).toBe(0);
  });

  it('asks nothing of a Codex signed in some other way', async () => {
    const codex = fakeCodex(() => {}, {
      account: { type: 'apiKey' },
      rateLimits,
    });
    const read = await readCodexRateLimits(
      { spawn: codex.spawn, env: {} },
      'x',
    );
    expect(read).toEqual({
      error:
        'Codex would sign in with an API key, not your ChatGPT plan. Run `codex logout`, then run `codex login` in a terminal and choose Sign in with ChatGPT.',
    });
    expect(codex.sent('account/rateLimits/read')).toEqual([]);
  });

  it('says so when Codex does not know the request', async () => {
    const codex = fakeCodex(() => {});
    const read = await readCodexRateLimits(
      { spawn: codex.spawn, env: {} },
      'x',
    );
    expect(read).toEqual({
      error: expect.stringContaining('Codex could not say its usage limits'),
    });
  });
});
