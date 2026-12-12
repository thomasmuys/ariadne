import { describe, expect, it } from 'vitest';
import {
  compareNeedsYou,
  needsAnswer,
  needsYouByProject,
  needsYouCount,
  needsYouGroup,
  runNeedsYou,
} from './needs-you.ts';
import type { AgentRun } from './runs.ts';

const RUN = '00000000-0000-4000-8000-000000000001';
const NOW = new Date('2026-12-12T09:00:00.000Z');

function run(fields: Partial<AgentRun>): AgentRun {
  return {
    id: RUN,
    projectId: null,
    taskId: null,
    folder: '/work/game',
    title: 'Add a pause menu',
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
    createdAt: '2026-12-12T07:00:00.000Z',
    updatedAt: '2026-12-12T08:00:00.000Z',
    endedAt: null,
    ...fields,
  };
}

const ask = (n: number, at: string) => ({
  requestId: `00000000-0000-4000-8000-0000000000a${n}`,
  tool: 'Bash',
  input: `{"command":"step ${n}"}`,
  at,
});

describe('runNeedsYou', () => {
  it('makes one item per permission prompt, keyed by the request', () => {
    const items = runNeedsYou(
      run({
        status: 'waiting',
        pending: [
          ask(1, '2026-12-12T08:10:00.000Z'),
          ask(2, '2026-12-12T08:20:00.000Z'),
        ],
      }),
      NOW,
    );
    expect(items).toEqual([
      {
        kind: 'permission',
        key: `permission:${RUN}:00000000-0000-4000-8000-0000000000a1`,
        projectId: null,
        runId: RUN,
        title: 'Add a pause menu',
        harness: 'claude',
        folder: '/work/game',
        waitingSince: '2026-12-12T08:10:00.000Z',
        requestId: '00000000-0000-4000-8000-0000000000a1',
        tool: 'Bash',
        input: '{"command":"step 1"}',
      },
      expect.objectContaining({
        key: `permission:${RUN}:00000000-0000-4000-8000-0000000000a2`,
      }),
    ]);
  });

  it('makes a review once a queued run’s work waits, and not while it works', () => {
    expect(
      runNeedsYou(
        run({
          review: 'pending',
          branch: 'ariadne/pause',
          endedAt: '2026-12-12T08:30:00.000Z',
        }),
        NOW,
      ),
    ).toEqual([
      {
        kind: 'review',
        key: `review:${RUN}`,
        projectId: null,
        runId: RUN,
        title: 'Add a pause menu',
        harness: 'claude',
        folder: '/work/game',
        waitingSince: '2026-12-12T08:30:00.000Z',
        branch: 'ariadne/pause',
      },
    ]);
    for (const status of ['queued', 'running'] as const)
      expect(runNeedsYou(run({ status, review: 'pending' }), NOW)).toEqual([]);
    expect(runNeedsYou(run({ review: 'accepted' }), NOW)).toEqual([]);
  });

  it('makes a problem of a failure in the last seven days, keyed by when it failed', () => {
    const failure = run({
      status: 'failed',
      error: 'Claude Code is not signed in.',
      endedAt: '2026-12-05T09:00:00.001Z',
    });
    expect(runNeedsYou(failure, NOW)).toEqual([
      {
        kind: 'failed',
        key: `failed:${RUN}:2026-12-05T09:00:00.001Z`,
        projectId: null,
        runId: RUN,
        title: 'Add a pause menu',
        harness: 'claude',
        folder: '/work/game',
        waitingSince: '2026-12-05T09:00:00.001Z',
        error: 'Claude Code is not signed in.',
      },
    ]);
    expect(
      runNeedsYou({ ...failure, endedAt: '2026-12-05T09:00:00.000Z' }, NOW),
    ).toEqual([]);
    for (const status of ['done', 'stopped', 'interrupted'] as const)
      expect(runNeedsYou(run({ status }), NOW)).toEqual([]);
  });
});

describe('the group, order and count rule', () => {
  const item = (
    kind: 'permission' | 'review' | 'failed',
    at: string,
    key = at,
  ) => ({
    kind,
    waitingSince: at,
    key,
  });

  it('puts questions, then plans and reviews, then problems', () => {
    expect(needsYouGroup('permission')).toBe('questions');
    expect(needsYouGroup('review')).toBe('plans');
    expect(needsYouGroup('failed')).toBe('problems');
  });

  it('orders by group, then the longest wait or the newest, then by key', () => {
    const items = [
      item('failed', '2026-12-01T00:00:00.000Z'),
      item('review', '2026-12-12T08:00:00.000Z'),
      item('permission', '2026-12-12T08:00:00.000Z', 'b'),
      item('permission', '2026-12-12T08:00:00.000Z', 'a'),
      item('permission', '2026-12-12T07:00:00.000Z', 'c'),
    ];
    expect(
      [...items].sort((x, y) => compareNeedsYou(x, y)).map((x) => x.key),
    ).toEqual([
      'c',
      'a',
      'b',
      '2026-12-12T08:00:00.000Z',
      '2026-12-01T00:00:00.000Z',
    ]);
    expect(
      [...items]
        .sort((x, y) => compareNeedsYou(x, y, 'newest'))
        .map((x) => x.key),
    ).toEqual([
      'a',
      'b',
      'c',
      '2026-12-12T08:00:00.000Z',
      '2026-12-01T00:00:00.000Z',
    ]);
  });

  it('counts what waits, read or not, leaving out what is snoozed', () => {
    expect(
      needsYouCount(
        [
          { snoozedUntil: null },
          { snoozedUntil: '2026-12-12T09:00:00.000Z' },
          { snoozedUntil: '2026-12-14T08:00:00.000Z' },
        ],
        NOW,
      ),
    ).toBe(2);
  });

  it('counts what waits per project, leaving out snoozed items and those of no project', () => {
    const A = '00000000-0000-4000-8000-0000000000aa';
    const B = '00000000-0000-4000-8000-0000000000bb';
    expect(
      needsYouByProject(
        [
          { projectId: A, snoozedUntil: null },
          { projectId: A, snoozedUntil: null },
          { projectId: B, snoozedUntil: '2026-12-14T08:00:00.000Z' },
          { projectId: null, snoozedUntil: null },
        ],
        NOW,
      ),
    ).toEqual({ [A]: 2 });
  });

  it('lets only items that need no answer be marked done', () => {
    expect(needsAnswer('permission')).toBe(true);
    expect(needsAnswer('review')).toBe(false);
    expect(needsAnswer('failed')).toBe(false);
  });
});
