import type { AgentRun } from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import { RunList } from './run-list.ts';

const RUN = '00000000-0000-4000-8000-0000000000a1';

function makeRun(
  updatedAt: string,
  status: AgentRun['status'] = 'running',
): AgentRun {
  return {
    id: RUN,
    projectId: null,
    taskId: null,
    folder: '/work',
    title: 'Fix it',
    model: null,
    harness: 'claude',
    connection: 'claude',
    identity: null,
    git: null,
    permissionMode: 'acceptEdits',
    where: 'computer',
    cloudUrl: null,
    status,
    sessionId: null,
    error: null,
    costUsd: null,
    pending: [],
    branch: null,
    review: null,
    pullRequestUrl: null,
    pairedWith: null,
    told: null,
    toldDismissed: null,
    createdAt: '2026-12-09T10:00:00.000Z',
    updatedAt,
    endedAt: null,
  };
}

describe('RunList', () => {
  it('never lets an older copy undo a newer one', () => {
    const list = new RunList();
    expect(list.put(makeRun('2026-12-09T10:00:05.000Z', 'done'))).toBe(true);
    expect(list.put(makeRun('2026-12-09T10:00:01.000Z', 'running'))).toBe(
      false,
    );
    expect(list.get(RUN)?.status).toBe('done');
    expect(list.shown('other')).toEqual([]);
  });
});
