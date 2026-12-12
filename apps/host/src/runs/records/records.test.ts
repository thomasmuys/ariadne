import {
  FAILED_RUN_DAYS,
  failedSince,
  runNeedsYou,
  type AgentRun,
} from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../../db/index.ts';
import { RunRecords } from './records.ts';

const NOW = new Date('2026-12-10T12:00:00.000Z');
let database: OpenedDatabase;
let records: RunRecords;
let n = 0;

beforeEach(() => {
  database = openDatabase(':memory:');
  records = new RunRecords({
    db: database.db,
    now: () => NOW,
    // A waiting run asks something; others never read it.
    pendingOf: () => [
      {
        requestId: '00000000-0000-4000-8000-00000000aaaa',
        tool: 'Bash',
        input: '{}',
        at: '2026-12-10T00:00:00.000Z',
      },
    ],
  });
});

afterEach(() => database.close());

/** Stores a run; times are minutes after 2026-12-10 00:00 UTC. */
function store(
  title: string,
  status: AgentRun['status'],
  {
    updated = 0,
    ended,
    review = null,
  }: {
    updated?: number;
    ended?: number;
    review?: AgentRun['review'];
  } = {},
): void {
  n += 1;
  const at = (minutes: number) =>
    new Date(Date.UTC(2026, 11, 10, 0, minutes)).toISOString();
  records.insert({
    id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
    folder: '/work/game',
    title,
    permissionMode: 'acceptEdits',
    status,
    review,
    createdAt: at(0),
    updatedAt: at(updated),
    endedAt: ended === undefined ? null : at(ended),
  });
}

const titles = (runs: AgentRun[]) => runs.map((run) => run.title);

describe('RunRecords.needingUser', () => {
  it('returns the runs that ask, wait for review or failed after the cutoff', () => {
    store('asks', 'waiting', { updated: 300 });
    store('review', 'done', { updated: 60, ended: 60, review: 'pending' });
    store('accepted', 'done', { ended: 400, review: 'accepted' });
    store('failed late', 'failed', { ended: 500 });
    store('failed early', 'failed', { ended: 50 });
    store('working', 'running', { updated: 600, review: 'pending' });
    store('requeued', 'queued', { ended: 450, review: 'pending' });

    expect(
      titles(records.needingUser('2026-12-10T02:00:00.000Z')).sort(),
    ).toEqual(['asks', 'failed late', 'review']);
  });

  it('agrees with runNeedsYou over every run', () => {
    const statuses: AgentRun['status'][] = [
      'queued',
      'running',
      'waiting',
      'done',
      'failed',
      'stopped',
      'interrupted',
    ];
    const reviews: AgentRun['review'][] = [
      null,
      'pending',
      'accepted',
      'discarded',
    ];
    let minute = 0;
    for (const status of statuses)
      for (const review of reviews)
        for (const ended of [undefined, 30, 90]) {
          minute += 1;
          store(`${status} ${review} ${ended}`, status, {
            updated: minute,
            review,
            ...(ended === undefined ? {} : { ended: ended + minute }),
          });
        }
    // Failures in the last FAILED_RUN_DAYS of a clock two hours on.
    const now = new Date(
      new Date('2026-12-10T02:00:00.000Z').getTime() +
        FAILED_RUN_DAYS * 24 * 60 * 60 * 1000,
    );
    const expected = records
      .list()
      .filter((run) => runNeedsYou(run, now).length > 0);
    expect(titles(records.needingUser(failedSince(now))).sort()).toEqual(
      titles(expected).sort(),
    );
  });
});

describe('RunRecords.endedSince', () => {
  it('returns runs that stopped working after a time, latest first, capped', () => {
    store('before', 'done', { ended: 100 });
    store('stopped', 'stopped', { ended: 200 });
    store('failed', 'failed', { ended: 500 });
    store('requeued', 'queued', { ended: 450, review: 'pending' });
    store('asks', 'waiting', { ended: 300 });
    expect(titles(records.endedSince('2026-12-10T02:00:00.000Z', 10))).toEqual([
      'failed',
      'requeued',
      'stopped',
    ]);
    expect(titles(records.endedSince('2026-12-10T02:00:00.000Z', 2))).toEqual([
      'failed',
      'requeued',
    ]);
  });

  it('reads a time without milliseconds as the same moment', () => {
    store("one o'clock", 'done', { ended: 60 });
    // `…01:00:00Z` sorts after `…01:00:00.000Z` as text, but is not later.
    expect(titles(records.endedSince('2026-12-10T00:59:59Z', 5))).toEqual([
      "one o'clock",
    ]);
    expect(records.endedSince('2026-12-10T01:00:00Z', 5)).toEqual([]);
  });
});
