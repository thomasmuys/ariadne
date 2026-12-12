import {
  NO_COST,
  NO_TOKENS,
  type UsageSummary,
  type UsageTokens,
} from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import {
  axisValue,
  barValue,
  emptyText,
  plansText,
  tokensShort,
  usageFigures,
} from './usage-figures.ts';

const tokens = (extra: Partial<UsageTokens>): UsageTokens => ({
  ...NO_TOKENS,
  ...extra,
});

/** Two tools over two days, with numbers from the mockup's scale. */
const SUMMARY: UsageSummary = {
  range: '7d',
  filter: {},
  outside: true,
  breakdown: { by: 'model', rows: [] },
  plans: null,
  choices: { tools: [], projects: [], accounts: [] },
  tokens: tokens({
    input: 131_000_000,
    cacheRead: 4_520_000_000,
    cacheWrite: 142_000_000,
    output: 38_400_000,
    reasoning: 9_100_000,
  }),
  cost: {
    ...NO_COST,
    usd: 3000,
    cacheSavingsUsd: 18_904.66,
    pricedTokens: 4_831_400_000,
  },
  sessions: 588,
  turns: 9000,
  tools: [
    {
      tool: 'codex',
      tokens: tokens({ input: 1_000_000_000, output: 620_000_000 }),
      cost: { ...NO_COST, usd: 1800, pricedTokens: 1_620_000_000 },
      sessions: 402,
    },
    {
      tool: 'claude',
      tokens: tokens({ cacheRead: 2_910_000_000 }),
      cost: { ...NO_COST, usd: 1200, pricedTokens: 2_910_000_000 },
      sessions: 186,
    },
  ],
  buckets: [
    {
      // Midday, so the day is the same in every time zone.
      start: '2026-12-10T12:00:00.000Z',
      end: '2026-12-11T12:00:00.000Z',
      tools: [
        { tool: 'codex', tokens: 500, usd: 2.5 },
        { tool: 'claude', tokens: 100, usd: 1 },
      ],
    },
    {
      start: '2026-12-11T12:00:00.000Z',
      end: '2026-12-12T12:00:00.000Z',
      tools: [],
    },
  ],
};

describe('usageFigures', () => {
  it('leads with the cost, then the tokens and sessions', () => {
    const figures = usageFigures(SUMMARY, 'cost');
    expect(figures.headline).toBe('$3,000.00');
    expect(figures.subline).toBe('at API prices · 4.83B tokens · 588 sessions');
    expect(figures.chartTitle).toBe('Daily cost at API prices');
  });

  it('gives each tool its share of the cost and its tokens', () => {
    const [codex, claude] = usageFigures(SUMMARY, 'cost').tools;
    expect(codex).toEqual({
      tool: 'codex',
      name: 'Codex',
      color: 'chart-2',
      sessions: '402 sessions',
      value: '$1,800.00',
      share: 0.6,
      detail: '60% of cost · 1.62B tokens',
    });
    expect(claude?.detail).toBe('40% of cost · 2.91B tokens');
    expect(claude?.color).toBe('chart-1');
  });

  it('puts the tool that cost most first on Cost, and the one with most tokens on Tokens', () => {
    expect(usageFigures(SUMMARY, 'cost').tools.map((row) => row.tool)).toEqual([
      'codex',
      'claude',
    ]);
    expect(
      usageFigures(SUMMARY, 'tokens').tools.map((row) => row.tool),
    ).toEqual(['claude', 'codex']);
  });

  it('counts in tokens on the Tokens tab', () => {
    const figures = usageFigures(SUMMARY, 'tokens');
    expect(figures.headline).toBe('4.83B');
    expect(figures.subline).toBe(
      'tokens · $3,000.00 at API prices · 588 sessions',
    );
    expect(figures.tools[0]?.value).toBe('2.91B');
    expect(figures.tools[0]?.detail).toBe(
      '60.2% of tokens · $1,200.00 at API prices',
    );
    expect(figures.chartTitle).toBe('Daily tokens');
  });

  it('stacks the tools in their own order, whatever they spent', () => {
    const { chart } = usageFigures(SUMMARY, 'cost');
    expect(chart.series).toEqual([
      { label: 'Claude Code', color: 'chart-1' },
      { label: 'Codex', color: 'chart-2' },
    ]);
    expect(chart.columns).toEqual([
      { label: 'Thu 10 Dec', tick: '10 Dec', values: [1, 2.5] },
      { label: 'Fri 11 Dec', tick: '11 Dec', values: [0, 0] },
    ]);
    expect(usageFigures(SUMMARY, 'tokens').chart.columns[0]?.values).toEqual([
      100, 500,
    ]);
  });

  it('adds up the totals and the tokens by type', () => {
    const figures = usageFigures(SUMMARY, 'cost');
    expect(figures.totals).toEqual([
      { label: 'Processed tokens', value: '4.83B', note: '' },
      { label: 'Cached input', value: '4.52B', note: '94.3% of input' },
      { label: 'Uncached input', value: '131M', note: '' },
      { label: 'Output', value: '38.4M', note: 'incl. 9.1M reasoning' },
      { label: 'Cache savings', value: '$18,904.66', note: 'at API prices' },
    ]);
    expect(figures.types.map((part) => [part.label, part.value])).toEqual([
      ['Input', 131_000_000],
      ['Cache read', 4_520_000_000],
      ['Cache write', 142_000_000],
      ['Output', 38_400_000],
    ]);
  });

  it('says Unpriced rather than $0 when no token had a price', () => {
    const unpriced: UsageSummary = {
      ...SUMMARY,
      cost: { ...NO_COST, unpricedTokens: 5000, localTokens: 2000 },
      tools: [
        {
          tool: 'gemini',
          tokens: tokens({ input: 5000 }),
          cost: { ...NO_COST, unpricedTokens: 5000 },
          sessions: 1,
        },
      ],
    };
    const cost = usageFigures(unpriced, 'cost');
    expect(cost.headline).toBe('Unpriced');
    expect(cost.tools[0]?.value).toBe('Unpriced');
    expect(cost.costNote).toBe(
      '5K tokens are unpriced: Ariadne has no price for their model. 2K tokens ran on a model on this computer, which costs nothing.',
    );
    expect(usageFigures(unpriced, 'tokens').tools[0]?.detail).toBe(
      '0% of tokens · Unpriced',
    );
    expect(usageFigures(unpriced, 'tokens').costNote).toBe('');
  });

  it('draws the last 24 hours by the hour', () => {
    const hourly = usageFigures(
      {
        ...SUMMARY,
        range: '24h',
        buckets: [
          {
            start: '2026-12-11T12:00:00.000Z',
            end: '2026-12-11T13:00:00.000Z',
            tools: [],
          },
        ],
      },
      'tokens',
    );
    expect(hourly.chartTitle).toBe('Hourly tokens');
    expect(hourly.columnHeading).toBe('Hour');
    expect(hourly.chart.columns[0]?.label).toMatch(/^Fri 11 Dec, /);
  });
});

describe('usage words', () => {
  it('writes counts to three figures', () => {
    expect(tokensShort(950)).toBe('950');
    expect(tokensShort(12_345)).toBe('12.3K');
    expect(tokensShort(4_730_000_000)).toBe('4.73B');
  });

  it('writes the axis short and bars in full', () => {
    expect(axisValue('cost', 300)).toBe('$300');
    expect(axisValue('cost', 2500)).toBe('$2.5K');
    expect(axisValue('cost', 0.25)).toBe('$0.25');
    expect(axisValue('tokens', 2e9)).toBe('2B');
    expect(barValue('cost', 1238.4)).toBe('$1,238.40');
    expect(barValue('tokens', 1_234_567)).toBe('1,234,567');
  });

  it('says why the view is empty', () => {
    expect(emptyText('24h')).toBe(
      'No AI work in the last 24 hours. Agent runs and chats count here as they work.',
    );
  });
});

describe('the plans line', () => {
  const plans = (usd: number, accounts: number, spent: number) => ({
    usd,
    accounts,
    monthStart: '2026-12-01T00:00:00.000Z',
    cost: { ...NO_COST, usd: spent, pricedTokens: spent > 0 ? 1 : 0 },
  });

  it('sets the month’s use beside the plans, and how many times it is worth', () => {
    expect(plansText(plans(300, 2, 3032.41))).toBe(
      '$3,032.41 of API use this month on $300.00 of plans, 10.1× what they cost',
    );
    expect(plansText(plans(20, 1, 8))).toBe(
      '$8.00 of API use this month on $20.00 of a plan, 0.4× what it costs',
    );
  });

  it('leaves the times out before anything was spent', () => {
    expect(plansText(plans(20, 1, 0))).toBe(
      '$0.00 of API use this month on $20.00 of a plan',
    );
  });
});
