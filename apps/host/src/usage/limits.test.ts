import { NO_TOKENS } from '@ariadne/contracts';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import type { LimitReport } from './limit-reports.ts';
import { windowName } from './limits.ts';
import { UsageStore } from './store.ts';

const RUN = '0b4f5c1e-1b5e-4f43-9a52-6a4d1f7a2c10';
const OTHER_RUN = '2d9c3a51-7c1e-4b6f-8d0e-3c5b7a9e1f20';

let dir: string;
let database: OpenedDatabase;
let now: Date;
let usage: UsageStore;

const names = (id: string) =>
  ({ claude: 'Personal', codex: 'Personal' })[id] ?? `Work (${id})`;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ariadne-limits-'));
  database = openDatabase(join(dir, 'workspace.db'));
  now = new Date('2026-12-11T16:58:00.000Z');
  usage = new UsageStore(database.db, () => now);
  for (const id of [RUN, OTHER_RUN])
    database.db.$client
      .prepare(
        `INSERT INTO agent_runs (id, folder, title, permission_mode, status, created_at, updated_at)
         VALUES (?, '/tmp', 'Fix the menu', 'ask', 'failed', ?, ?)`,
      )
      .run(id, now.toISOString(), now.toISOString());
});

afterEach(() => {
  database.close();
  rmSync(dir, { recursive: true, force: true });
});

const window = (id: string, extra: Partial<LimitReport> = {}): LimitReport => ({
  window: id,
  minutes: id === 'five_hour' ? 300 : 10_080,
  label: null,
  usedPercent: 42,
  resetsAt: '2026-12-11T18:30:00.000Z',
  status: 'allowed',
  plan: null,
  ...extra,
});

const limits = (range: '24h' | '30d' = '30d', outside = true) =>
  usage.limits.limits({ range, names, outside });

describe('LimitStore', () => {
  it("lists each account's windows, shortest first, with when each was reported", () => {
    usage.limits.report({ tool: 'claude', account: 'claude' }, [
      window('seven_day_opus', { usedPercent: 78 }),
      window('five_hour'),
      window('seven_day', { usedPercent: 61 }),
    ]);
    const [account] = limits().accounts;
    expect(account).toMatchObject({
      tool: 'claude',
      account: 'claude',
      accountName: 'Personal',
      problem: null,
    });
    expect(account?.windows).toEqual([
      {
        id: 'five_hour',
        name: 'Five hours',
        usedPercent: 42,
        resetsAt: '2026-12-11T18:30:00.000Z',
        status: 'allowed',
        asOf: '2026-12-11T16:58:00.000Z',
      },
      expect.objectContaining({ name: 'Week', usedPercent: 61 }),
      expect.objectContaining({ name: 'Week, Opus', usedPercent: 78 }),
    ]);
  });

  it('keeps them across a restart, saying how old they are', () => {
    usage.limits.report({ tool: 'claude', account: 'claude' }, [
      window('five_hour'),
    ]);
    now = new Date('2026-12-11T20:00:00.000Z');
    const reopened = new UsageStore(database.db, () => now);
    const [account] = reopened.limits.limits({
      range: '30d',
      names,
      outside: true,
    }).accounts;
    expect(account?.windows[0]).toMatchObject({
      usedPercent: 42,
      asOf: '2026-12-11T16:58:00.000Z',
    });
  });

  it('changes only the windows and fields a report names', () => {
    usage.limits.report({ tool: 'codex', account: 'codex' }, [
      window('codex:primary', { minutes: 300, plan: 'Pro plan' }),
      window('codex:secondary', { usedPercent: 30 }),
    ]);
    now = new Date('2026-12-11T17:01:00.000Z');
    usage.limits.report({ tool: 'codex', account: 'codex' }, [
      window('codex:primary', {
        minutes: null,
        usedPercent: 91,
        resetsAt: null,
      }),
    ]);
    const [account] = limits().accounts;
    expect(account?.plan).toBe('Pro plan');
    expect(account?.windows).toEqual([
      expect.objectContaining({
        name: 'Five hours',
        usedPercent: 91,
        resetsAt: '2026-12-11T18:30:00.000Z',
        asOf: '2026-12-11T17:01:00.000Z',
      }),
      expect.objectContaining({
        name: 'Week',
        usedPercent: 30,
        asOf: '2026-12-11T16:58:00.000Z',
      }),
    ]);
  });

  it('counts a reached limit once until it resets, with the runs it stopped', () => {
    const reached = window('five_hour', {
      status: 'reached',
      usedPercent: 100,
    });
    const claude = { tool: 'claude', account: 'claude' } as const;
    usage.limits.report(claude, [reached]);
    usage.limits.stopped(claude, reached.window, RUN);
    now = new Date('2026-12-11T17:30:00.000Z');
    usage.limits.report(claude, [reached]);
    usage.limits.stopped(claude, reached.window, OTHER_RUN);
    usage.limits.stopped(claude, reached.window, OTHER_RUN);
    usage.limits.report(claude, [reached]);
    expect(limits().hits).toEqual([
      {
        tool: 'claude',
        account: 'claude',
        accountName: 'Personal',
        window: 'Five hours',
        reachedAt: '2026-12-11T16:58:00.000Z',
        resetsAt: '2026-12-11T18:30:00.000Z',
        runs: 2,
      },
    ]);
    // After the reset, reaching it again is a new hit.
    now = new Date('2026-12-11T23:40:00.000Z');
    usage.limits.report({ tool: 'claude', account: 'claude' }, [
      { ...reached, resetsAt: '2026-12-12T04:40:00.000Z' },
    ]);
    expect(limits().hits.map((hit) => [hit.reachedAt, hit.runs])).toEqual([
      ['2026-12-11T23:40:00.000Z', 0],
      ['2026-12-11T16:58:00.000Z', 2],
    ]);
  });

  it('tells a run which limit stopped it and when it resets', () => {
    expect(usage.limits.runLimit(RUN)).toBeNull();
    const claude = { tool: 'claude', account: 'claude' } as const;
    const opus = window('seven_day_opus', { status: 'reached' });
    usage.limits.report(claude, [opus]);
    expect(usage.limits.runLimit(RUN)).toBeNull();
    usage.limits.stopped(claude, opus.window, RUN);
    expect(usage.limits.runLimit(RUN)).toEqual({
      tool: 'claude',
      window: 'Week, Opus',
      resetsAt: '2026-12-11T18:30:00.000Z',
    });
    expect(usage.limits.runLimit(OTHER_RUN)).toBeNull();
  });

  it('links no run that was deleted', () => {
    database.db.$client.prepare('DELETE FROM agent_runs WHERE id = ?').run(RUN);
    const claude = { tool: 'claude', account: 'claude' } as const;
    const reached = window('five_hour', { status: 'reached' });
    usage.limits.report(claude, [reached]);
    usage.limits.stopped(claude, reached.window, RUN);
    expect(limits().hits[0]?.runs).toBe(0);
  });

  it('lists only the hits in the range', () => {
    usage.limits.report({ tool: 'claude', account: 'claude' }, [
      window('five_hour', { status: 'reached' }),
    ]);
    now = new Date('2026-12-13T12:00:00.000Z');
    expect(limits('24h').hits).toEqual([]);
    expect(limits('30d').hits).toHaveLength(1);
  });

  it('lists accounts that spent tokens lately, before their tool reports limits', () => {
    usage.record({
      owner: {
        tool: 'claude',
        connection: 'claude-w0rk1234',
        identityId: null,
        projectId: null,
      },
      sessionId: null,
      cumulative: false,
      reports: [
        {
          model: 'claude-opus-5-5',
          tokens: { ...NO_TOKENS, input: 100 },
          costUsd: null,
          reported: true,
        },
      ],
    });
    expect(limits().accounts).toEqual([
      {
        tool: 'claude',
        account: 'claude-w0rk1234',
        accountName: 'Work (claude-w0rk1234)',
        plan: null,
        windows: [],
        problem: null,
      },
    ]);
  });

  it('shows why limits could not be read, until they are', () => {
    usage.limits.report({ tool: 'codex', account: 'codex' }, [
      window('codex:primary'),
    ]);
    usage.limits.setProblem('codex', 'codex', 'Codex did not answer in time.');
    expect(limits().accounts[0]?.problem).toBe('Codex did not answer in time.');
    usage.limits.report({ tool: 'codex', account: 'codex' }, [
      window('codex:primary'),
    ]);
    expect(limits().accounts[0]?.problem).toBeNull();
  });

  it('says what tools without limits spent over five hours and a week', () => {
    const spend = (at: string, input: number) => {
      now = new Date(at);
      usage.record({
        owner: {
          tool: 'gemini',
          connection: 'gemini',
          identityId: null,
          projectId: null,
        },
        sessionId: null,
        cumulative: false,
        reports: [
          {
            model: 'gemini-3-pro',
            tokens: { ...NO_TOKENS, input, output: 10 },
            costUsd: null,
            reported: true,
          },
        ],
      });
    };
    spend('2026-12-11T15:00:00.000Z', 1_000);
    spend('2026-12-08T09:00:00.000Z', 5_000);
    spend('2026-11-20T09:00:00.000Z', 9_000);
    now = new Date('2026-12-11T16:58:00.000Z');
    expect(limits().unreported).toEqual([
      { tool: 'gemini', fiveHours: 1_010, week: 6_020 },
    ]);
  });

  it('hears each report', () => {
    const heard: string[] = [];
    usage.limits.onChange((at) => heard.push(at));
    usage.limits.report({ tool: 'claude', account: 'claude' }, []);
    usage.limits.report({ tool: 'claude', account: 'claude' }, [
      window('five_hour'),
    ]);
    expect(heard).toEqual(['2026-12-11T16:58:00.000Z']);
  });

  it('takes no account that is not a connection', () => {
    usage.limits.report({ tool: 'claude', account: '../../etc' }, [
      window('five_hour'),
    ]);
    expect(limits().accounts).toEqual([]);
  });
});

describe('windowName', () => {
  it("names Claude's windows and Codex's by their length", () => {
    expect(windowName('claude', 'seven_day_sonnet', null, null)).toBe(
      'Week, Sonnet',
    );
    expect(windowName('claude', 'some_new_window', null, null)).toBe(
      'Some new window',
    );
    expect(windowName('codex', 'codex:primary', 300, null)).toBe('Five hours');
    expect(windowName('codex', 'mini:secondary', 10_080, 'GPT-6 mini')).toBe(
      'Week, GPT-6 mini',
    );
    expect(windowName('codex', 'codex:primary', 1_440, null)).toBe('Day');
    expect(windowName('codex', 'codex:secondary', null, null)).toBe(
      'Long window',
    );
  });
});
