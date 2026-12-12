import { NO_TOKENS, type UsageTool } from '@ariadne/contracts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConversationStore } from '../conversations/store.ts';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { migrationsBefore } from '../test-migrations.ts';
import { PriceTable } from './price-table.ts';
import { UsageStore } from './store.ts';

let database: OpenedDatabase;
let now: Date;
let usage: UsageStore;

beforeEach(() => {
  vi.stubEnv('TZ', 'Europe/Brussels');
  database = openDatabase(':memory:');
  now = new Date('2026-12-11T10:20:00Z');
  const prices = new PriceTable(database.db, {
    source: 'test',
    fetchedAt: '2026-12-01T00:00:00.000Z',
    // $1 per thousand input tokens, $2 per thousand output, cache reads a tenth.
    models: {
      'claude-opus-5-5': { input: 0.001, output: 0.002, cacheRead: 0.0001 },
      'gpt-6-sol': { input: 0.001, output: 0.002 },
    },
  });
  usage = new UsageStore(database.db, () => now, prices);
});

afterEach(() => database.close());

interface Turn {
  at: string;
  tool?: UsageTool;
  model?: string | null;
  session?: string;
  input?: number;
  cacheRead?: number;
  output?: number;
  costUsd?: number | null;
}

function spend({
  at,
  tool = 'claude',
  model = 'claude-opus-5-5',
  session = 's1',
  input = 0,
  cacheRead = 0,
  output = 0,
  costUsd = null,
}: Turn) {
  now = new Date(at);
  usage.record({
    owner: {
      tool,
      connection: tool,
      identityId: null,
      projectId: null,
    },
    sessionId: session,
    cumulative: false,
    reports: [
      {
        model,
        tokens: { ...NO_TOKENS, input, cacheRead, output },
        costUsd,
        reported: true,
      },
    ],
  });
}

describe('usage summary', () => {
  it('adds up tokens, cost and sessions per tool over the range', () => {
    spend({ at: '2026-12-10T09:00:00.000Z', input: 1000, output: 500 });
    spend({ at: '2026-12-10T09:05:00.000Z', input: 1000, cacheRead: 10_000 });
    spend({
      at: '2026-12-11T08:00:00.000Z',
      tool: 'codex',
      model: 'gpt-6-sol',
      session: 't1',
      input: 2000,
    });
    // Older than 7 days: outside the range.
    spend({ at: '2026-11-01T09:00:00.000Z', session: 's0', input: 99_000 });
    now = new Date('2026-12-11T10:20:00Z');

    const week = usage.summary({ range: '7d' });
    expect(week.tokens).toEqual({
      ...NO_TOKENS,
      input: 4000,
      cacheRead: 10_000,
      output: 500,
    });
    // Claude: $2 input + $1 output + $1 cache read; Codex: $2 input.
    expect(week.cost.usd).toBeCloseTo(6);
    // The cache read 10,000 tokens at a tenth of $1 per thousand: $9 saved.
    expect(week.cost.cacheSavingsUsd).toBeCloseTo(9);
    expect(week.sessions).toBe(2);
    expect(week.turns).toBe(3);
    expect(
      week.tools.map(({ tool, sessions, cost }) => ({
        tool,
        sessions,
        usd: Math.round(cost.usd),
      })),
    ).toEqual([
      { tool: 'claude', sessions: 1, usd: 4 },
      { tool: 'codex', sessions: 1, usd: 2 },
    ]);
  });

  it('draws a bucket per local day, today last, with each tool’s share', () => {
    // 23:30 in Brussels on the 9th, and 00:30 on the 10th.
    spend({ at: '2026-12-09T22:30:00.000Z', input: 1000 });
    spend({ at: '2026-12-09T23:30:00.000Z', input: 3000 });
    now = new Date('2026-12-11T10:20:00Z');

    const { buckets } = usage.summary({ range: '7d' });
    expect(buckets).toHaveLength(7);
    expect(buckets[0]?.start).toBe('2026-12-04T23:00:00.000Z');
    expect(buckets.at(-1)?.start).toBe('2026-12-10T23:00:00.000Z');
    expect(buckets.at(-1)?.end).toBe('2026-12-11T23:00:00.000Z');
    const day = (start: string) =>
      buckets.find((bucket) => bucket.start === start)?.tools;
    expect(day('2026-12-08T23:00:00.000Z')).toEqual([
      { tool: 'claude', tokens: 1000, usd: 1 },
    ]);
    expect(day('2026-12-09T23:00:00.000Z')).toEqual([
      { tool: 'claude', tokens: 3000, usd: 3 },
    ]);
    expect(day('2026-12-10T23:00:00.000Z')).toEqual([]);
  });

  it('splits days where the time zone’s midnight falls on a quarter hour', () => {
    vi.stubEnv('TZ', 'Asia/Kathmandu');
    // 23:50 and 00:10 in Kathmandu (UTC+5:45).
    spend({ at: '2026-12-10T18:05:00.000Z', input: 100 });
    spend({ at: '2026-12-10T18:25:00.000Z', input: 200 });
    now = new Date('2026-12-11T10:20:00Z');

    const { buckets } = usage.summary({ range: '7d' });
    expect(buckets.at(-1)).toEqual({
      start: '2026-12-10T18:15:00.000Z',
      end: '2026-12-11T18:15:00.000Z',
      tools: [{ tool: 'claude', tokens: 200, usd: 0.2 }],
    });
    expect(buckets.at(-2)?.tools).toEqual([
      { tool: 'claude', tokens: 100, usd: 0.1 },
    ]);
  });

  it('draws the last 24 hours by the hour', () => {
    spend({ at: '2026-12-11T10:05:00.000Z', input: 100 });
    spend({ at: '2026-12-10T11:59:00.000Z', input: 200 });
    // 24 hours ago, to the quarter hour: the first, partial bucket.
    spend({ at: '2026-12-10T10:16:00.000Z', input: 400 });
    // A little more than a day ago: before it.
    spend({ at: '2026-12-10T10:14:00.000Z', input: 800 });
    now = new Date('2026-12-11T10:20:00Z');

    const day = usage.summary({ range: '24h' });
    expect(day.buckets).toHaveLength(25);
    expect(day.buckets[0]).toMatchObject({
      start: '2026-12-10T10:15:00.000Z',
      end: '2026-12-10T11:00:00.000Z',
    });
    expect(day.buckets.at(-1)).toMatchObject({
      start: '2026-12-11T10:00:00.000Z',
      end: '2026-12-11T11:00:00.000Z',
    });
    expect(day.tokens.input).toBe(700);
  });

  it('prices a model the table lacks at what its tool said, and only then', () => {
    spend({
      at: '2026-12-11T08:00:00.000Z',
      model: 'claude-future',
      input: 1000,
      costUsd: 0.5,
    });
    spend({
      at: '2026-12-11T08:01:00.000Z',
      tool: 'gemini',
      model: 'gemini-x',
      session: 'g1',
      input: 700,
    });
    now = new Date('2026-12-11T10:20:00Z');

    const { cost, tools } = usage.summary({ range: '30d' });
    expect(cost.usd).toBeCloseTo(0.5);
    expect(cost.pricedTokens).toBe(1000);
    expect(cost.unpricedTokens).toBe(700);
    expect(tools.find((each) => each.tool === 'gemini')?.cost.usd).toBe(0);
  });

  it('prices the bars as the total does, so they add up to it', () => {
    // A model the table lacks, whose tool said the cost of one turn only.
    spend({
      at: '2026-12-10T08:00:00.000Z',
      model: 'claude-future',
      input: 1000,
      costUsd: 0.5,
    });
    spend({
      at: '2026-12-11T08:00:00.000Z',
      model: 'claude-future',
      input: 1000,
    });
    now = new Date('2026-12-11T10:20:00Z');

    const week = usage.summary({ range: '7d' });
    expect(week.cost.usd).toBe(0);
    expect(week.cost.unpricedTokens).toBe(2000);
    const bars = week.buckets.flatMap((bucket) => bucket.tools);
    expect(bars.map((bar) => bar.usd)).toEqual([0, 0]);
  });

  it('sums entries into quarters as they are recorded, on a new workspace', () => {
    spend({ at: '2026-12-11T08:01:00.000Z', input: 5 });
    spend({ at: '2026-12-11T08:14:00.000Z', input: 6 });
    expect(
      database.db.$client
        .prepare('SELECT start, input, turns FROM usage_slices')
        .all(),
    ).toEqual([{ start: '2026-12-11T08:00:00.000Z', input: 11, turns: 2 }]);
  });

  it('counts a conversation once though it spoke to two tools', () => {
    new ConversationStore(database.db, () => now).create('c1', 'Plans');
    const turn = (tool: UsageTool) =>
      usage.record({
        owner: {
          tool,
          connection: tool,
          identityId: null,
          projectId: null,
          conversationId: 'c1',
        },
        sessionId: `${tool}-session`,
        cumulative: false,
        reports: [
          { model: null, tokens: NO_TOKENS, costUsd: null, reported: false },
        ],
      });
    now = new Date('2026-12-11T09:00:00Z');
    turn('claude');
    turn('codex');
    turn('codex');
    now = new Date('2026-12-11T10:20:00Z');
    const day = usage.summary({ range: '24h' });
    expect(day.sessions).toBe(1);
    expect(day.tools.map((each) => [each.tool, each.sessions])).toEqual([
      ['claude', 1],
      ['codex', 1],
    ]);
    expect(day.turns).toBe(3);
  });

  it('says when any turn was recorded', () => {
    const heard: string[] = [];
    const stop = usage.onSpent((at) => heard.push(at));
    spend({ at: '2026-12-11T08:00:00.000Z', input: 10 });
    stop();
    spend({ at: '2026-12-11T08:01:00.000Z', input: 10 });
    expect(heard).toEqual(['2026-12-11T08:00:00.000Z']);
  });
});

describe('the usage slices migrations (0086, 0087)', () => {
  it('sums the entries an older build kept', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ariadne-usage-slices-'));
    try {
      const file = join(dir, 'workspace.db');
      const old = openDatabase(file, {
        migrationsFolder: migrationsBefore(dir, '0086_usage_slices'),
      });
      const entry = old.db.$client.prepare(
        `INSERT INTO usage_entries (at, tool, model, session_id, input, output, cost_usd)
         VALUES (?, 'claude', ?, ?, ?, ?, ?)`,
      );
      entry.run(
        '2026-12-11T08:01:00.000Z',
        'claude-future',
        's1',
        1000,
        0,
        0.25,
      );
      entry.run(
        '2026-12-11T08:14:59.999Z',
        'claude-future',
        's1',
        500,
        100,
        0.25,
      );
      entry.run('2026-12-11T08:15:00.000Z', null, 's2', 7, 0, null);
      old.close();

      const opened = openDatabase(file);
      try {
        expect(
          opened.db.$client
            .prepare(
              'SELECT start, model, input, output, cost_usd, with_cost, turns FROM usage_slices ORDER BY start',
            )
            .all(),
        ).toEqual([
          {
            start: '2026-12-11T08:00:00.000Z',
            model: 'claude-future',
            input: 1500,
            output: 100,
            cost_usd: 0.5,
            with_cost: 2,
            turns: 2,
          },
          {
            start: '2026-12-11T08:15:00.000Z',
            model: '',
            input: 7,
            output: 0,
            cost_usd: null,
            with_cost: 0,
            turns: 1,
          },
        ]);
        expect(
          opened.db.$client
            .prepare('SELECT session FROM usage_session_slices ORDER BY start')
            .all(),
        ).toEqual([{ session: 'session:s1' }, { session: 'session:s2' }]);
      } finally {
        opened.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('the ACP cached input migration (0098)', () => {
  it('takes cached input out of the input Gemini, Copilot and Antigravity runs kept, and sums them again', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ariadne-usage-acp-cache-'));
    // [at, tool, source, model, connection, session, request, input,
    //  cache read, cache write, cost, reported], and the input after 0098.
    type Row = [
      string,
      string,
      string,
      string | null,
      string | null,
      string,
      string,
      number,
      number,
      number,
      number | null,
      number,
    ];
    const rows: [Row, number][] = [
      // The figures from #1024: Gemini CLI and Copilot CLI over ACP.
      [
        [
          '2026-12-11T08:01:00.000Z',
          'gemini',
          'ariadne',
          'gemini-2.5-pro',
          'gemini',
          's1',
          'g1',
          4321,
          4000,
          0,
          0.01,
          1,
        ],
        321,
      ],
      [
        [
          '2026-12-11T08:14:00.000Z',
          'gemini',
          'ariadne',
          'gemini-2.5-pro',
          'gemini',
          's1',
          'g2',
          4321,
          4000,
          0,
          null,
          1,
        ],
        321,
      ],
      // Another model in the same quarter and session.
      [
        [
          '2026-12-11T08:05:00.000Z',
          'gemini',
          'ariadne',
          'gemini-3-pro',
          'gemini',
          's1',
          'g4',
          700,
          600,
          50,
          0.02,
          1,
        ],
        50,
      ],
      [
        [
          '2026-12-11T08:20:00.000Z',
          'gemini',
          'ariadne',
          null,
          null,
          's2',
          'g3',
          900,
          100,
          0,
          null,
          1,
        ],
        800,
      ],
      [
        [
          '2026-12-11T08:01:00.000Z',
          'copilot',
          'ariadne',
          'gpt-5.4',
          'copilot',
          's3',
          'c1',
          1234,
          1000,
          0,
          null,
          1,
        ],
        234,
      ],
      [
        [
          '2026-12-11T08:01:00.000Z',
          'antigravity',
          'ariadne',
          null,
          null,
          's4',
          'a1',
          50,
          40,
          20,
          null,
          1,
        ],
        0,
      ],
      [
        [
          '2026-12-11T08:02:00.000Z',
          'antigravity',
          'ariadne',
          null,
          null,
          's4',
          'a2',
          0,
          0,
          0,
          null,
          0,
        ],
        0,
      ],
      // Logs read from outside and other tools already count input apart.
      [
        [
          '2026-12-11T08:01:00.000Z',
          'gemini',
          'outside',
          'gemini-2.5-pro',
          null,
          's5',
          'o1',
          321,
          4000,
          0,
          null,
          1,
        ],
        321,
      ],
      [
        [
          '2026-12-11T08:01:00.000Z',
          'codex',
          'ariadne',
          'gpt-5.4',
          'codex',
          's6',
          'x1',
          300,
          1000,
          0,
          0.02,
          1,
        ],
        300,
      ],
    ];
    const insert = `INSERT INTO usage_entries (at, tool, source, model, connection, session_id, request_id, input, cache_read, cache_write, cost_usd, reported)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    const tables = (db: OpenedDatabase) =>
      ['usage_entries', 'usage_slices', 'usage_session_slices'].map((table) =>
        db.db.$client
          .prepare(`SELECT * FROM ${table} ORDER BY 1, 2, 3, 4, 5, 6, 7, 8`)
          .all(),
      );
    try {
      const file = join(dir, 'workspace.db');
      const old = openDatabase(file, {
        migrationsFolder: migrationsBefore(dir, '0098_usage_acp_cached_input'),
      });
      const before = old.db.$client.prepare(insert);
      for (const [row] of rows) before.run(...row);
      old.close();
      // What the triggers keep for the same turns counted the new way.
      const fresh = openDatabase(join(dir, 'fresh.db'));
      const after = fresh.db.$client.prepare(insert);
      for (const [row, input] of rows) after.run(...row.with(7, input));

      const opened = openDatabase(file);
      try {
        const [entries, slices, sessions] = tables(opened);
        expect(
          (entries as { request_id: string; input: number }[]).map((entry) => [
            entry.request_id,
            entry.input,
          ]),
        ).toEqual(rows.map(([row, input]) => [row[6], input]));
        expect([slices, sessions]).toEqual(tables(fresh).slice(1));
        expect(slices).toHaveLength(7);
      } finally {
        opened.close();
        fresh.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
