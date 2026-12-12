import type {
  NeedsYouAnswer,
  NeedsYouDraft,
  NeedsYouItem,
} from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { needsYouState } from '../db/needs-you-schema.ts';
import { NeedsYou } from './needs-you.ts';
import type { NeedsYouSource } from './source.ts';

const RUN_A = '00000000-0000-4000-8000-00000000000a';
const RUN_B = '00000000-0000-4000-8000-00000000000b';
const REQUEST = '00000000-0000-4000-8000-0000000000f1';

/** A source whose items a test sets by hand, scope by scope. */
class FakeSource implements NeedsYouSource {
  readonly scopes = new Map<string, NeedsYouDraft[]>();
  readonly answers: { key: string; answer: NeedsYouAnswer }[] = [];
  /** Whether an answer reports the change at once, as runs do. */
  reportAtOnce = true;
  #listener: ((scope: string, items: NeedsYouDraft[]) => void) | undefined;

  set(scope: string, items: NeedsYouDraft[]): void {
    this.scopes.set(scope, items);
    this.#listener?.(scope, items);
  }

  list(): NeedsYouDraft[] {
    return [...this.scopes.values()].flat();
  }
  find(key: string): NeedsYouDraft | undefined {
    return this.list().find((item) => item.key === key);
  }
  scopeOf(item: NeedsYouDraft): string {
    return `run:${item.runId}`;
  }
  onChange(listener: (scope: string, items: NeedsYouDraft[]) => void): void {
    this.#listener = listener;
  }
  answer(item: NeedsYouDraft, answer: NeedsYouAnswer): boolean {
    this.answers.push({ key: item.key, answer });
    const scope = this.scopeOf(item);
    const left = (this.scopes.get(scope) ?? []).filter(
      (other) => other.key !== item.key,
    );
    if (this.reportAtOnce) this.set(scope, left);
    else this.scopes.set(scope, left);
    return true;
  }
  close(): void {}
}

function permission(runId: string, at: string, title = 'Fix the build') {
  return {
    kind: 'permission',
    key: `permission:${runId}:${REQUEST}`,
    projectId: null,
    runId,
    title,
    harness: 'claude',
    folder: '/work/game',
    waitingSince: at,
    requestId: REQUEST,
    tool: 'Bash',
    input: '{"command":"npm test"}',
  } satisfies NeedsYouDraft;
}

function review(runId: string, at: string, title = 'Add a pause menu') {
  return {
    kind: 'review',
    key: `review:${runId}`,
    projectId: null,
    runId,
    title,
    harness: 'claude',
    folder: '/work/game',
    waitingSince: at,
    branch: 'ariadne/pause-menu',
  } satisfies NeedsYouDraft;
}

function failed(runId: string, at: string, title = 'Nightly sync') {
  return {
    kind: 'failed',
    key: `failed:${runId}:${at}`,
    projectId: null,
    runId,
    title,
    harness: 'claude',
    folder: '/work/game',
    waitingSince: at,
    error: 'Claude Code is not signed in.',
  } satisfies NeedsYouDraft;
}

let database: OpenedDatabase;
let source: FakeSource;
let clock: Date;
let counts: number[];

beforeEach(() => {
  database = openDatabase(':memory:');
  source = new FakeSource();
  clock = new Date('2026-12-12T09:00:00.000Z');
  counts = [];
});

afterEach(() => database.close());

function start(): NeedsYou {
  const needsYou = new NeedsYou({
    db: database.db,
    sources: [source],
    now: () => clock,
  });
  needsYou.onChange(({ count }) => counts.push(count));
  return needsYou;
}

const keys = (items: NeedsYouItem[]) => items.map((item) => item.key);

describe('NeedsYou', () => {
  it('lists questions, then reviews, then problems, the longest wait first', () => {
    const needsYou = start();
    source.set(`run:${RUN_A}`, [review(RUN_A, '2026-12-12T07:00:00.000Z')]);
    source.set(`run:${RUN_B}`, [
      failed(RUN_B, '2026-12-11T07:00:00.000Z'),
      permission(RUN_B, '2026-12-12T08:00:00.000Z'),
    ]);

    const { items, count } = needsYou.list();
    expect(keys(items)).toEqual([
      `permission:${RUN_B}:${REQUEST}`,
      `review:${RUN_A}`,
      `failed:${RUN_B}:2026-12-11T07:00:00.000Z`,
    ]);
    expect(keys(needsYou.waiting())).toEqual(keys(items));
    expect(items.map((item) => item.group)).toEqual([
      'questions',
      'plans',
      'problems',
    ]);
    expect(
      items.every((item) => !item.read && item.snoozedUntil === null),
    ).toBe(true);
    expect(needsYou.waiting()).toEqual(items);
    expect(count).toBe(3);
    expect(needsYou.count()).toBe(3);
    // Each change told listeners the count then.
    expect(counts).toEqual([1, 3]);
  });

  it('marks items read by key or by run, and unread again, telling listeners only of changes', () => {
    const needsYou = start();
    source.set(`run:${RUN_A}`, [permission(RUN_A, '2026-12-12T08:00:00.000Z')]);
    source.set(`run:${RUN_B}`, [review(RUN_B, '2026-12-12T07:00:00.000Z')]);
    counts = [];

    expect(needsYou.markRead({ runId: RUN_A }, true)).toBe(1);
    expect(needsYou.markRead({ runId: RUN_A }, true)).toBe(0);
    expect(needsYou.markRead({ keys: [`review:${RUN_B}`] }, true)).toBe(1);
    expect(needsYou.list().items.every((item) => item.read)).toBe(true);
    // Reading changes no count: what waits still waits.
    expect(needsYou.count()).toBe(2);

    expect(needsYou.markRead({ keys: [`review:${RUN_B}`] }, false)).toBe(1);
    expect(needsYou.markRead({ keys: ['review:unknown'] }, false)).toBe(0);
    expect(needsYou.list().items.map((item) => item.read)).toEqual([
      true,
      false,
    ]);
    expect(counts).toEqual([2, 2, 2]);
  });

  it('marks reviews and problems done, keeps them hidden while they last, and refuses questions', () => {
    const needsYou = start();
    const ask = permission(RUN_A, '2026-12-12T08:00:00.000Z');
    const work = review(RUN_B, '2026-12-12T07:00:00.000Z');
    source.set(`run:${RUN_A}`, [ask]);
    source.set(`run:${RUN_B}`, [work]);

    expect(() => needsYou.done([ask.key, work.key])).toThrow(
      '“Fix the build” waits for your answer',
    );
    expect(needsYou.count()).toBe(2);

    expect(needsYou.done([work.key, 'review:gone'])).toEqual([work.key]);
    expect(needsYou.done([work.key])).toEqual([]);
    expect(keys(needsYou.list().items)).toEqual([ask.key]);
    expect(keys(needsYou.waiting())).toEqual([ask.key]);
    expect(needsYou.history(undefined, 10).entries).toMatchObject([
      { key: work.key, outcome: 'done', answer: null, kind: 'review' },
    ]);

    // The run reports again, its review still pending: still done.
    source.set(`run:${RUN_B}`, [work]);
    expect(needsYou.count()).toBe(1);
    // Once it leaves, its state goes, with no second history entry.
    source.set(`run:${RUN_B}`, []);
    expect(needsYou.history(undefined, 10).entries).toHaveLength(1);
    expect(
      database.db
        .select()
        .from(needsYouState)
        .all()
        .map((row) => row.key),
    ).toEqual([ask.key]);
  });

  it('brings items marked done back on undo, without their history entry', () => {
    const needsYou = start();
    const work = review(RUN_B, '2026-12-12T07:00:00.000Z');
    const broke = failed(RUN_A, '2026-12-12T06:00:00.000Z');
    source.set(`run:${RUN_B}`, [work]);
    source.set(`run:${RUN_A}`, [broke]);
    needsYou.done([work.key, broke.key]);
    counts = [];

    // Not done, or gone: skipped.
    expect(needsYou.undone(['review:gone'])).toBe(0);
    expect(needsYou.undone([work.key, broke.key])).toBe(2);
    expect(needsYou.undone([work.key])).toBe(0);
    expect(needsYou.count()).toBe(2);
    expect(needsYou.history(undefined, 10).entries).toEqual([]);
    expect(counts).toEqual([2]);

    // Done again writes a fresh entry; once the item leaves, none more.
    needsYou.done([work.key]);
    source.set(`run:${RUN_B}`, []);
    expect(needsYou.history(undefined, 10).entries).toMatchObject([
      { key: work.key, outcome: 'done' },
    ]);
  });

  it('counts what waits per project for the rail', () => {
    const needsYou = start();
    const project = '00000000-0000-4000-8000-0000000000cc';
    source.set(`run:${RUN_A}`, [
      { ...review(RUN_A, '2026-12-12T07:00:00.000Z'), projectId: project },
    ]);
    source.set(`run:${RUN_B}`, [failed(RUN_B, '2026-12-12T06:00:00.000Z')]);
    expect(needsYou.counts()).toEqual({
      count: 2,
      byProject: { [project]: 1 },
    });
  });

  it('answers through the source and keeps what was answered', () => {
    const needsYou = start();
    const ask = permission(RUN_A, '2026-12-12T08:00:00.000Z');
    source.set(`run:${RUN_A}`, [ask]);
    clock = new Date('2026-12-12T09:05:00.000Z');

    expect(
      needsYou.answer(ask.key, {
        kind: 'permission',
        allow: false,
        message: ' use the emulator instead ',
      }),
    ).toBe(true);
    expect(source.answers).toEqual([
      {
        key: ask.key,
        answer: {
          kind: 'permission',
          allow: false,
          message: ' use the emulator instead ',
        },
      },
    ]);
    expect(needsYou.count()).toBe(0);
    expect(needsYou.history(undefined, 10).entries).toEqual([
      {
        id: 1,
        key: ask.key,
        kind: 'permission',
        projectId: null,
        runId: RUN_A,
        title: 'Fix the build',
        outcome: 'answered',
        answer: 'Denied: use the emulator instead',
        waitingSince: '2026-12-12T08:00:00.000Z',
        leftAt: '2026-12-12T09:05:00.000Z',
      },
    ]);
    // Gone: a second answer reaches nobody.
    expect(needsYou.answer(ask.key, { kind: 'permission', allow: true })).toBe(
      false,
    );
    expect(source.answers).toHaveLength(1);
  });

  it('keeps an answer’s history when the source reports the change later', () => {
    source.reportAtOnce = false;
    const needsYou = start();
    const ask = permission(RUN_A, '2026-12-12T08:00:00.000Z');
    source.set(`run:${RUN_A}`, [ask]);
    counts = [];
    expect(needsYou.answer(ask.key, { kind: 'permission', allow: true })).toBe(
      true,
    );
    expect(counts).toEqual([0]);
    source.set(`run:${RUN_A}`, []);
    expect(needsYou.history(undefined, 10).entries).toMatchObject([
      { outcome: 'answered', answer: 'Allowed' },
    ]);
  });

  it('notes items that left on their own, such as an answer given in the run', () => {
    const needsYou = start();
    source.set(`run:${RUN_A}`, [permission(RUN_A, '2026-12-12T08:00:00.000Z')]);
    source.set(`run:${RUN_A}`, []);
    expect(needsYou.count()).toBe(0);
    expect(needsYou.history(undefined, 10).entries).toMatchObject([
      { kind: 'permission', outcome: 'resolved', answer: null },
    ]);
    expect(counts).toEqual([1, 0]);
  });

  it('keeps read and done across a restart, and notes what left meanwhile', () => {
    const first = start();
    const ask = permission(RUN_A, '2026-12-12T08:00:00.000Z');
    const work = review(RUN_B, '2026-12-12T07:00:00.000Z');
    const problem = failed(RUN_B, '2026-12-11T07:00:00.000Z');
    source.set(`run:${RUN_A}`, [ask]);
    source.set(`run:${RUN_B}`, [work, problem]);
    first.markRead({ keys: [ask.key] }, true);
    first.done([problem.key]);
    first.close();

    // While the host was off, the review was decided elsewhere.
    source = new FakeSource();
    source.scopes.set(`run:${RUN_A}`, [ask]);
    source.scopes.set(`run:${RUN_B}`, [problem]);
    const second = start();

    expect(second.list().items).toMatchObject([{ key: ask.key, read: true }]);
    expect(
      second
        .history(undefined, 10)
        .entries.map((entry) => [entry.key, entry.outcome]),
    ).toEqual([
      [work.key, 'resolved'],
      [problem.key, 'done'],
    ]);
  });

  it('counts snoozed items out but still lists them', () => {
    const needsYou = start();
    const work = review(RUN_B, '2026-12-12T07:00:00.000Z');
    source.set(`run:${RUN_B}`, [work]);
    database.db
      .update(needsYouState)
      .set({ snoozedUntil: '2026-12-14T08:00:00.000Z' })
      .run();
    expect(needsYou.list()).toMatchObject({
      items: [{ key: work.key, snoozedUntil: '2026-12-14T08:00:00.000Z' }],
      count: 0,
    });
    expect(needsYou.waiting()).toEqual([]);
    clock = new Date('2026-12-14T08:00:00.000Z');
    expect(keys(needsYou.waiting())).toEqual([work.key]);
    expect(needsYou.count()).toBe(1);
  });

  it('pages the history back and forgets entries after 90 days', () => {
    const needsYou = start();
    for (let i = 0; i < 5; i++) {
      const runId = `00000000-0000-4000-8000-00000000010${i}`;
      source.set(`run:${runId}`, [review(runId, '2026-12-12T07:00:00.000Z')]);
      source.set(`run:${runId}`, []);
    }
    const page = needsYou.history(undefined, 3);
    expect(page.entries.map((entry) => entry.id)).toEqual([5, 4, 3]);
    expect(page.more).toBe(true);
    expect(needsYou.history(3, 3)).toMatchObject({
      entries: [{ id: 2 }, { id: 1 }],
      more: false,
    });

    // 90 days and an hour on, the next entry clears the old ones.
    clock = new Date('2027-03-12T10:00:00.000Z');
    source.set(`run:${RUN_A}`, [review(RUN_A, '2027-03-12T09:00:00.000Z')]);
    source.set(`run:${RUN_A}`, []);
    expect(needsYou.history(undefined, 10).entries.map((e) => e.id)).toEqual([
      6,
    ]);
  });
});
