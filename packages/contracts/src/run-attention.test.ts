import type { AgentRun } from './runs.ts';
import { describe, expect, it } from 'vitest';
import { attentionRuns, needsUser, toReview } from './run-attention.ts';

let n = 0;
function run(fields: Partial<AgentRun>): AgentRun {
  n += 1;
  return {
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    projectId: null,
    taskId: null,
    folder: '/work/game',
    title: `Run ${n}`,
    model: null,
    harness: 'claude',
    connection: 'claude',
    identity: null,
    git: null,
    permissionMode: 'acceptEdits',
    where: 'computer',
    cloudUrl: null,
    status: 'done',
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
    createdAt: '2026-12-09T08:00:00.000Z',
    updatedAt: '2026-12-09T08:00:00.000Z',
    endedAt: null,
    ...fields,
  };
}

const SINCE = '2026-12-09T20:00:00.000Z';

describe('toReview', () => {
  it('is true once a queued run with pending work stopped working', () => {
    expect(toReview(run({ status: 'done', review: 'pending' }))).toBe(true);
    expect(toReview(run({ status: 'running', review: 'pending' }))).toBe(false);
    expect(toReview(run({ status: 'done', review: 'accepted' }))).toBe(false);
  });
});

describe('needsUser', () => {
  it('is true for a question waiting and for work to review', () => {
    expect(needsUser(run({ status: 'waiting' }))).toBe(true);
    expect(needsUser(run({ status: 'done', review: 'pending' }))).toBe(true);
    expect(needsUser(run({ status: 'running', review: 'pending' }))).toBe(
      false,
    );
    expect(needsUser(run({ status: 'queued', review: 'pending' }))).toBe(false);
    expect(needsUser(run({ status: 'done', review: 'accepted' }))).toBe(false);
  });
});

describe('attentionRuns', () => {
  it('lists runs that wait first, then runs that ended since, latest first', () => {
    const asking = run({
      title: 'asking',
      status: 'waiting',
      updatedAt: '2026-12-10T07:00:00.000Z',
    });
    const review = run({
      title: 'review',
      status: 'done',
      review: 'pending',
      updatedAt: '2026-12-09T09:00:00.000Z',
      endedAt: '2026-12-09T09:00:00.000Z',
    });
    const overnight = run({
      title: 'overnight',
      status: 'done',
      endedAt: '2026-12-10T03:00:00.000Z',
    });
    const failed = run({
      title: 'failed',
      status: 'failed',
      endedAt: '2026-12-10T05:00:00.000Z',
    });
    const before = run({
      title: 'before',
      status: 'done',
      endedAt: '2026-12-09T19:00:00.000Z',
    });
    const working = run({ title: 'working', status: 'running' });
    const queued = run({ title: 'queued', status: 'queued' });
    const titles = attentionRuns(
      [overnight, before, working, asking, queued, failed, review],
      SINCE,
    ).map((r) => r.title);
    expect(titles).toEqual(['review', 'asking', 'failed', 'overnight']);
  });
});
