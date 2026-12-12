import type { AgentRun } from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { NeedsYou } from './needs-you.ts';
import { RunSource, type RunsForNeedsYou } from './run-source.ts';

const RUN = '00000000-0000-4000-8000-000000000001';
const ENDED = '2026-12-05T09:00:00.000Z';
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

function failedRun(): AgentRun {
  return {
    id: RUN,
    projectId: null,
    taskId: null,
    folder: '/work/game',
    title: 'Nightly sync',
    model: null,
    harness: 'claude',
    connection: 'claude',
    identity: null,
    git: null,
    permissionMode: 'acceptEdits',
    where: 'computer',
    cloudUrl: null,
    status: 'failed',
    sessionId: null,
    error: 'Claude Code is not signed in.',
    costUsd: null,
    pending: [],
    branch: null,
    review: null,
    pullRequestUrl: null,
    pairedWith: null,
    told: null,
    toldDismissed: null,
    createdAt: ENDED,
    updatedAt: ENDED,
    endedAt: ENDED,
  };
}

/** Agent runs with one failed run. */
function runs(): RunsForNeedsYou {
  const run = failedRun();
  return {
    needingUser: (failedAfter) => (run.endedAt! > failedAfter ? [run] : []),
    get: (id) => {
      if (id !== RUN) throw new Error('No such run');
      return run;
    },
    onChange: () => () => undefined,
    answer: () => false,
  };
}

let database: OpenedDatabase;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  database = openDatabase(':memory:');
});
afterEach(() => {
  database.close();
  vi.useRealTimers();
});

describe('RunSource', () => {
  it('lets a failure leave on its own after seven days, telling Needs you', () => {
    vi.setSystemTime(new Date(Date.parse(ENDED) + WEEK_MS - 60_000));
    const clock = () => new Date();
    const source = new RunSource(runs(), clock);
    const needsYou = new NeedsYou({ db: database.db, sources: [source] });
    const counts: number[] = [];
    needsYou.onChange(({ count }) => counts.push(count));
    expect(needsYou.count()).toBe(1);

    vi.advanceTimersByTime(60_001);
    expect(counts).toEqual([0]);
    expect(needsYou.list().items).toEqual([]);
    expect(needsYou.history(undefined, 5).entries).toMatchObject([
      { kind: 'failed', outcome: 'resolved', runId: RUN },
    ]);
    needsYou.close();
  });

  it('finds an item by its key, and nothing for keys it does not own', () => {
    vi.setSystemTime(new Date(Date.parse(ENDED) + 60_000));
    const clock = () => new Date();
    const source = new RunSource(runs(), clock);
    expect(source.find(`failed:${RUN}:${ENDED}`, clock())).toMatchObject({
      kind: 'failed',
      title: 'Nightly sync',
    });
    for (const key of [
      `failed:${RUN}:2026-12-01T00:00:00.000Z`,
      `review:${RUN}`,
      'failed:00000000-0000-4000-8000-000000000009:x',
      'sign-in:claude',
      'permission:not-a-run:x',
    ])
      expect(source.find(key, clock())).toBeUndefined();
    source.close();
  });
});
