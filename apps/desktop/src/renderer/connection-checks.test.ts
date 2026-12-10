import type { ConnectionStatus } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  checkConnections,
  checkConnectionsUnlessRecent,
  onConnectionChecks,
  resetConnectionChecks,
  statusOf,
} from './connection-checks.ts';

const CLAUDE: ConnectionStatus = {
  id: 'claude',
  found: '/bin/claude',
  version: '1.0',
  signedIn: true,
  account: null,
  problem: null,
  fixes: [],
};

/** A host whose answers the test hands out one by one. */
function host() {
  const answers: ((value: unknown) => void)[] = [];
  const fails: ((error: Error) => void)[] = [];
  const call = vi.fn(
    () =>
      new Promise((resolve, reject) => {
        answers.push(resolve);
        fails.push(reject);
      }),
  );
  return { api: { call: call as never }, call, answers, fails };
}

afterEach(() => {
  vi.useRealTimers();
  resetConnectionChecks();
});

describe('connection checks', () => {
  it('shares a check on its way, and tells every listener once', async () => {
    const h = host();
    const heard = vi.fn();
    onConnectionChecks(heard);
    const first = checkConnections(h.api);
    const second = checkConnections(h.api);
    expect(h.call).toHaveBeenCalledTimes(1);
    h.answers[0]!([CLAUDE]);
    expect(await first).toEqual([CLAUDE]);
    expect(await second).toEqual([CLAUDE]);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(statusOf('claude')).toEqual(CLAUDE);
    // The next one asks again: the user may have signed in meanwhile.
    void checkConnections(h.api);
    expect(h.call).toHaveBeenCalledTimes(2);
  });

  it('keeps the last answer when a check fails', async () => {
    const h = host();
    const done = checkConnections(h.api);
    h.answers[0]!([CLAUDE]);
    await done;
    const failed = checkConnections(h.api);
    h.fails[1]!(new Error('Not connected'));
    await expect(failed).rejects.toThrow('Not connected');
    expect(statusOf('claude')).toEqual(CLAUDE);
  });

  it('skips a check when the last answer is recent', async () => {
    vi.useFakeTimers();
    const h = host();
    const done = checkConnections(h.api);
    h.answers[0]!([CLAUDE]);
    await done;
    await checkConnectionsUnlessRecent(h.api);
    expect(h.call).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(60_000);
    void checkConnectionsUnlessRecent(h.api);
    expect(h.call).toHaveBeenCalledTimes(2);
  });
});
