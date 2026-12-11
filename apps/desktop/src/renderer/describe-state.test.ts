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
    ).toEqual({
      word: 'Connected',
      label: 'Connected to host 0.0.0',
      detail: 'Host 0.0.0',
      tone: 'ok',
    });
  });

  it('says when agents cannot reach the workspace', () => {
    expect(
      describeHostState({
        status: 'connected',
        health: {
          status: 'ok',
          protocolVersion: 1,
          hostVersion: '0.0.0',
          startedAt: '2026-12-08T20:00:00Z',
          agentAccess: { status: 'off', reason: 'port 47701 is in use' },
        },
      }),
    ).toEqual({
      word: 'Agent access off',
      label: 'Connected to host 0.0.0. Agent access off: port 47701 is in use',
      detail:
        "Agents connected over MCP can't reach your workspace: port 47701 is in use.",
      tone: 'pending',
    });
  });

  it('shows the retry countdown while reconnecting', () => {
    expect(
      describeHostState({ status: 'reconnecting', attempt: 3, retryInMs: 1500 })
        .label,
    ).toBe('Host unavailable, retrying in 2 s (attempt 3)');
  });

  it("keeps the status icon's name to one short word", () => {
    expect(describeHostState({ status: 'stopped' }).word).toBe('Offline');
    expect(describeHostState({ status: 'connecting' }).word).toBe('Starting');
  });
});
