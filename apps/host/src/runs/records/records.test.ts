import {
  attentionRuns,
  MAX_ATTENTION_RUNS,
  type AgentRun,
} from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../../db/index.ts';
import { RunRecords } from './records.ts';

let database: OpenedDatabase;
let records: RunRecords;
let n = 0;

beforeEach(() => {
  database = openDatabase(':memory:');
  records = new RunRecords({
    db: database.db,
    now: () => new Date('2026-12-10T12:00:00.000Z'),
    pendingOf: () => [],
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

describe('RunRecords.attention', () => {
  it('returns the runs that wait, oldest ask first, then those that ended since, latest first', () => {
    store('late ask', 'waiting', { updated: 300 });
    store('review', 'done', { updated: 60, ended: 60, review: 'pending' });
    store('accepted', 'done', { ended: 400, review: 'accepted' });
    store('before', 'done', { ended: 100 });
    store('failed', 'failed', { ended: 500 });
    store('working', 'running', { updated: 600 });
    store('requeued', 'queued', { ended: 450, review: 'pending' });
    store('stopped', 'stopped', { ended: 200 });

    expect(titles(records.attention('2026-12-10T02:00:00.000Z'))).toEqual([
      'review',
      'late ask',
      'failed',
      'requeued',
      'accepted',
      'stopped',
    ]);
  });

  it('agrees with attentionRuns over every run', () => {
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
    for (const status of statuses) {
      for (const review of reviews) {
        for (const ended of [undefined, 30, 90]) {
          minute += 1;
          store(`${status} ${review} ${ended}`, status, {
            updated: minute,
            review,
            ...(ended === undefined ? {} : { ended: ended + minute }),
          });
        }
      }
    }
    const since = '2026-12-10T01:00:00.000Z';
    expect(titles(records.attention(since))).toEqual(
      titles(attentionRuns(records.list(), since).slice(0, MAX_ATTENTION_RUNS)),
    );
  });

  it('caps the answer and keeps the runs that wait first', () => {
    for (let i = 0; i < MAX_ATTENTION_RUNS + 10; i++) {
      store(`ended ${i}`, 'done', { ended: 100 + i });
    }
    store('asks', 'waiting', { updated: 5 });
    const runs = records.attention('2026-12-10T00:00:00.000Z');
    expect(runs).toHaveLength(MAX_ATTENTION_RUNS);
    expect(runs[0]!.title).toBe('asks');
    expect(runs[1]!.title).toBe(`ended ${MAX_ATTENTION_RUNS + 9}`);
  });

  it('reads a time without milliseconds as the same moment', () => {
    store("one o'clock", 'done', { ended: 60 });
    // `…01:00:00Z` sorts after `…01:00:00.000Z` as text, but is not later.
    expect(titles(records.attention('2026-12-10T00:59:59Z'))).toEqual([
      "one o'clock",
    ]);
    expect(records.attention('2026-12-10T01:00:00Z')).toEqual([]);
  });
});
