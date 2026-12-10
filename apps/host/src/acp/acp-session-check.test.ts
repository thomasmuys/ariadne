import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { ANTIGRAVITY, fakeAcp } from '../runs/acp-stand-in.ts';
import type { AcpAccess } from './acp-access.ts';
import { ANTIGRAVITY_CLI } from './acp-agents.ts';
import { checkAcpSession } from './acp-session-check.ts';

const home = mkdtempSync(join(tmpdir(), 'acp-session-check-'));
afterAll(() => rmSync(home, { recursive: true, force: true }));

function access(
  fake: ReturnType<typeof fakeAcp>,
  fields: Partial<AcpAccess> = {},
): AcpAccess {
  return {
    agent: ANTIGRAVITY_CLI,
    find: fake.find,
    spawn: fake.spawn,
    env: {},
    home,
    ...fields,
  };
}

describe('checkAcpSession', () => {
  it('opens a session without a prompt, then stops the agent', async () => {
    const fake = fakeAcp(() => {}, ANTIGRAVITY);
    expect(await checkAcpSession(access(fake))).toBeUndefined();
    expect(fake.sent('session/new')).toHaveLength(1);
    expect(fake.sent('session/prompt')).toEqual([]);
    expect(fake.started[0]?.program.args).toEqual(['g.js', 'acp']);
    expect(fake.killed).toBe(1);
  });

  it('says when the agent is not signed in', async () => {
    const fake = fakeAcp(() => {}, { ...ANTIGRAVITY, authRequired: true });
    expect(await checkAcpSession(access(fake))).toMatch(
      /^Antigravity CLI is not signed in: run `agy`/,
    );
  });

  it('gives up on an agent that never answers', async () => {
    const fake = fakeAcp(() => {}, { ...ANTIGRAVITY, silent: true });
    expect(await checkAcpSession(access(fake), { timeoutMs: 20 })).toMatch(
      /did not open a session in time/,
    );
    expect(fake.killed).toBe(1);
  });

  it('stops the agent when asked', async () => {
    const fake = fakeAcp(() => {}, { ...ANTIGRAVITY, silent: true });
    const stop = new AbortController();
    const checking = checkAcpSession(access(fake), { signal: stop.signal });
    await new Promise((resolve) => setTimeout(resolve, 10));
    stop.abort();
    expect(await checking).toBe('Ariadne closed before the check ended.');
    expect(fake.killed).toBe(1);
  });

  it('says when it is not installed, and starts nothing', async () => {
    const fake = fakeAcp(() => {}, ANTIGRAVITY);
    expect(
      await checkAcpSession(
        access(fake, { find: () => Promise.resolve(undefined) }),
      ),
    ).toBe(ANTIGRAVITY_CLI.notInstalled);
    expect(fake.started).toEqual([]);
  });
});
