import {
  NO_TOKENS,
  type ConnectionId,
  type UsageTool,
} from '@ariadne/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openDatabase, type OpenedDatabase } from '../db/index.ts';
import { workspaceMeta } from '../db/schema.ts';
import { PlanStore, plansInScope, pricedAccounts } from './plans.ts';
import { PriceTable } from './price-table.ts';
import { UsageStore } from './store.ts';

let database: OpenedDatabase;
let now: Date;
let usage: UsageStore;
let accounts: ConnectionId[];
let plans: PlanStore;

beforeEach(() => {
  vi.stubEnv('TZ', 'Europe/Brussels');
  database = openDatabase(':memory:');
  now = new Date('2026-12-11T10:20:00Z');
  const prices = new PriceTable(database.db, {
    source: 'test',
    fetchedAt: '2026-12-01T00:00:00.000Z',
    // $1 per thousand input tokens.
    models: {
      'claude-opus-5-5': { input: 0.001, output: 0.002 },
      'gpt-6-sol': { input: 0.001, output: 0.002 },
    },
  });
  usage = new UsageStore(database.db, () => now, prices);
  accounts = pricedAccounts([{ id: 'claude-abcd1234' }]);
  plans = new PlanStore(database.db, () => accounts);
});

afterEach(() => database.close());

function spend(
  at: string,
  input: number,
  {
    tool = 'claude',
    account = tool,
  }: { tool?: UsageTool; account?: string } = {},
) {
  now = new Date(at);
  usage.record({
    owner: { tool, connection: account, identityId: null, projectId: null },
    sessionId: `${account}-${at}`,
    cumulative: false,
    reports: [
      {
        model: tool === 'codex' ? 'gpt-6-sol' : 'claude-opus-5-5',
        tokens: { ...NO_TOKENS, input },
        costUsd: null,
        reported: true,
      },
    ],
  });
}

describe('plan prices', () => {
  it('keeps a price per account, to the cent, and takes one away', () => {
    expect(plans.prices()).toEqual({});
    plans.set('claude', 200);
    expect(plans.set('codex', 22.999)).toEqual({ claude: 200, codex: 23 });
    expect(plans.set('claude', null)).toEqual({ codex: 23 });
    // A fresh store reads what was kept, as after a restart.
    expect(new PlanStore(database.db, () => accounts).prices()).toEqual({
      codex: 23,
    });
  });

  it('tells every listener the new prices', () => {
    const heard = vi.fn();
    const stop = plans.onChange(heard);
    plans.set('gemini', 20);
    stop();
    plans.set('gemini', 25);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard).toHaveBeenCalledWith({ gemini: 20 });
  });

  it('refuses a model on this computer and an account that is gone', () => {
    expect(() => plans.set('local', 10)).toThrow(/no plan/);
    expect(() => plans.set('codex-zzzz9999', 10)).toThrow(/gone/);
  });

  it('counts a removed account’s price nowhere, and keeps it for when it comes back', () => {
    plans.set('claude-abcd1234', 100);
    accounts = pricedAccounts([]);
    expect(plans.prices()).toEqual({});
    accounts = pricedAccounts([{ id: 'claude-abcd1234' }]);
    expect(plans.prices()).toEqual({ 'claude-abcd1234': 100 });
  });

  it('reads past a stored value it can’t use, and keeps it when writing', () => {
    database.db
      .insert(workspaceMeta)
      .values({
        key: 'usage.plans',
        value: JSON.stringify({ claude: -5, codex: 'x', gemini: 20 }),
      })
      .run();
    expect(plans.prices()).toEqual({ gemini: 20 });
    plans.set('copilot', 10);
    const raw = database.db.select().from(workspaceMeta).all();
    expect(
      JSON.parse(raw.find((row) => row.key === 'usage.plans')?.value ?? ''),
    ).toEqual({ claude: -5, codex: 'x', gemini: 20, copilot: 10 });
  });
});

describe('plans in scope', () => {
  const prices = { claude: 200, 'claude-abcd1234': 100, codex: 20 } as const;

  it('adds up every price, a tool’s or one account’s', () => {
    const all = ['claude', 'claude-abcd1234', 'codex'];
    expect(plansInScope(prices, {})).toEqual({ usd: 320, accounts: all });
    expect(plansInScope(prices, { tool: 'claude' })).toEqual({
      usd: 300,
      accounts: ['claude', 'claude-abcd1234'],
    });
    expect(plansInScope(prices, { account: 'codex' })).toEqual({
      usd: 20,
      accounts: ['codex'],
    });
    expect(plansInScope(prices, { source: 'ariadne' })).toEqual({
      usd: 320,
      accounts: all,
    });
  });

  it('has none for a project, an unrecorded account, or no price', () => {
    expect(plansInScope(prices, { project: null })).toBeNull();
    expect(plansInScope(prices, { account: null })).toBeNull();
    expect(plansInScope(prices, { tool: 'gemini' })).toBeNull();
    expect(plansInScope({}, {})).toBeNull();
  });
});

describe('the usage summary’s plans', () => {
  it('sets this calendar month’s use at API prices beside the plans’ prices', () => {
    // Last month, in Brussels time: 30 November, 23:30 is 22:30 UTC.
    spend('2026-11-30T22:30:00.000Z', 50_000);
    // This month: from 1 December, 00:00 in Brussels.
    spend('2026-11-30T23:30:00.000Z', 3_000);
    spend('2026-12-10T09:00:00.000Z', 2_000, { tool: 'codex' });
    spend('2026-12-11T09:00:00.000Z', 1_000, { account: 'claude-abcd1234' });
    // An account without a price, and one nobody recorded: neither counts.
    spend('2026-12-11T09:10:00.000Z', 70_000, { tool: 'gemini' });
    spend('2026-12-11T09:20:00.000Z', 80_000, { account: '' });
    now = new Date('2026-12-11T10:20:00Z');
    const summary = (filter = {}) =>
      usage.summary({
        range: '7d',
        filter,
        plans: { claude: 200, 'claude-abcd1234': 100, codex: 20 },
      });

    expect(summary().plans).toMatchObject({
      usd: 320,
      accounts: 3,
      monthStart: '2026-11-30T23:00:00.000Z',
      cost: { usd: 6 },
    });
    expect(summary({ tool: 'claude' }).plans).toMatchObject({
      usd: 300,
      cost: { usd: 4 },
    });
    expect(summary({ account: 'codex' }).plans).toMatchObject({
      usd: 20,
      cost: { usd: 2 },
    });
    expect(summary({ project: null }).plans).toBeNull();
    expect(usage.summary({ range: '7d' }).plans).toBeNull();
  });
});
