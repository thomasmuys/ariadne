import type { AgentRun } from './runs.ts';
import { describe, expect, it } from 'vitest';
import { runNeedsYou, toReview } from './needs-you.ts';
import { attentionRuns } from './run-attention.ts';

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

const NOW = new Date('2026-12-10T08:00:00.000Z');
const needs = (r: AgentRun, now: Date) => runNeedsYou(r, now).length > 0;
const ASK = {
  requestId: '00000000-0000-4000-8000-00000000aaaa',
  tool: 'Bash',
  input: '{"command":"ls"}',
  at: '2026-12-10T07:00:00.000Z',
};

describe('what needs the user in a run', () => {
  it('is true for a question, work to review and a recent failure', () => {
    expect(needs(run({ status: 'waiting', pending: [ASK] }), NOW)).toBe(true);
    expect(needs(run({ status: 'done', review: 'pending' }), NOW)).toBe(true);
    expect(
      needs(
        run({ status: 'failed', endedAt: '2026-12-09T08:00:00.000Z' }),
        NOW,
      ),
    ).toBe(true);
    expect(
      needs(
        run({ status: 'failed', endedAt: '2026-12-01T08:00:00.000Z' }),
        NOW,
      ),
    ).toBe(false);
    expect(needs(run({ status: 'running', review: 'pending' }), NOW)).toBe(
      false,
    );
    expect(needs(run({ status: 'queued', review: 'pending' }), NOW)).toBe(
      false,
    );
    expect(needs(run({ status: 'done', review: 'accepted' }), NOW)).toBe(false);
  });
});

describe('attentionRuns', () => {
  it('lists runs that wait by Needs you’s order, then runs that ended since, latest first', () => {
    const asking = run({
      title: 'asking',
      status: 'waiting',
      pending: [ASK],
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
    const oldFailure = run({
      title: 'old failure',
      status: 'failed',
      endedAt: '2026-12-01T05:00:00.000Z',
    });
    const before = run({
      title: 'before',
      status: 'done',
      endedAt: '2026-12-09T19:00:00.000Z',
    });
    const working = run({ title: 'working', status: 'running' });
    const queued = run({ title: 'queued', status: 'queued' });
    const titles = attentionRuns(
      [overnight, before, working, asking, queued, failed, review, oldFailure],
      SINCE,
      NOW,
    ).map((r) => r.title);
    // Questions, then reviews, then problems; then what ended since.
    expect(titles).toEqual(['asking', 'review', 'failed', 'overnight']);
  });
});
