import { describe, expect, it } from 'vitest';
import { describeHostState } from './describe-state.ts';

describe('describeHostState', () => {
  it('names the host version when connected', () => {
    expect(
      describeHostState({
        status: 'connected',
        health: {
          status: 'ok',
          protocolVersion: 1,
          hostVersion: '0.0.0',
          startedAt: '2026-12-08T20:00:00Z',
        },
      }),
    ).toEqual({ label: 'Connected to host 0.0.0', tone: 'ok' });
  });

  it('shows the retry countdown while reconnecting', () => {
    expect(
      describeHostState({ status: 'reconnecting', attempt: 3, retryInMs: 1500 })
        .label,
    ).toBe('Host unavailable, retrying in 2 s (attempt 3)');
  });
});
