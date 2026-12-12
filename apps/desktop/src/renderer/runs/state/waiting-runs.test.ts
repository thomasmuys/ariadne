import type { AgentRun } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { WaitingRuns } from './waiting-runs.ts';

const A = '00000000-0000-4000-8000-0000000000a1';
const B = '00000000-0000-4000-8000-0000000000b2';
const ASK_1 = '00000000-0000-4000-8000-00000000c001';
const ASK_2 = '00000000-0000-4000-8000-00000000c002';

function makeRun(id: string, second: number, asks: string[] = []): AgentRun {
  return {
    id,
    projectId: null,
    taskId: null,
    folder: '/work',
    title: 'Fix it',
    model: null,
    harness: 'claude',
    connection: 'claude',
    identity: null,
    git: null,
    permissionMode: 'ask',
    where: 'computer',
    cloudUrl: null,
    status: asks.length > 0 ? 'waiting' : 'running',
    sessionId: null,
    error: null,
    costUsd: null,
    pending: asks.map((requestId) => ({
      requestId,
      tool: 'Bash',
      input: '{}',
      at: '2026-12-10T10:00:00.000Z',
    })),
    branch: null,
    review: null,
    pullRequestUrl: null,
    pairedWith: null,
    told: null,
    toldDismissed: null,
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: `2026-12-10T10:00:${String(second).padStart(2, '0')}.000Z`,
    endedAt: null,
  };
}

describe('WaitingRuns', () => {
  it('counts runs waiting for an answer', () => {
    const runs = new WaitingRuns();
    runs.put(makeRun(A, 1, [ASK_1]));
    runs.put(makeRun(B, 1));
    expect(runs.count()).toBe(1);
  });

  it('stops counting a run once it is answered', () => {
    const runs = new WaitingRuns();
    runs.put(makeRun(A, 1, [ASK_1]));
    runs.put(makeRun(A, 2));
    expect(runs.count()).toBe(0);
  });

  it('stops counting a run once the user has seen it', () => {
    const runs = new WaitingRuns();
    runs.put(makeRun(A, 1, [ASK_1]));
    runs.put(makeRun(B, 1, [ASK_2]));
    expect(runs.seen(A)).toEqual([ASK_1]);
    expect(runs.seen(A)).toEqual([]);
    expect(runs.count()).toBe(1);
  });

  it('takes questions seen in another window', () => {
    const runs = new WaitingRuns();
    runs.addSeen([ASK_1]);
    runs.put(makeRun(A, 1, [ASK_1]));
    expect(runs.count()).toBe(0);
  });

  it('counts a seen run again when it asks something new', () => {
    const runs = new WaitingRuns();
    runs.put(makeRun(A, 1, [ASK_1]));
    runs.seen(A);
    runs.put(makeRun(A, 2, [ASK_1, ASK_2]));
    expect(runs.count()).toBe(1);
  });

  it('keeps a newer change over an older list', () => {
    const runs = new WaitingRuns();
    runs.put(makeRun(A, 5));
    runs.put(makeRun(A, 1, [ASK_1]));
    expect(runs.count()).toBe(0);
  });
});
