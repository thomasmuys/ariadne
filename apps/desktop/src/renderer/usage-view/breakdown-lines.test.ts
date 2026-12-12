import {
  NO_COST,
  NO_TOKENS,
  type UsageBreakdownBy,
  type UsageBreakdownRow,
  type UsageSummary,
} from '@ariadne/contracts';
import { describe, expect, it } from 'vitest';
import {
  breakdownCsv,
  breakdownLines,
  columnHeading,
} from './breakdown-lines.ts';

function row(
  key: string,
  usd: number,
  tokens: number,
  extra: Partial<UsageBreakdownRow> = {},
): UsageBreakdownRow {
  return {
    key,
    name: key,
    tools: ['claude'],
    sessions: 2,
    tokens: { ...NO_TOKENS, input: tokens },
    cost: {
      ...NO_COST,
      usd,
      pricedTokens: usd > 0 ? tokens : 0,
      unpricedTokens: usd > 0 ? 0 : tokens,
    },
    opens: null,
    ...extra,
  };
}

function summary(
  by: UsageBreakdownBy,
  rows: UsageBreakdownRow[],
  range: UsageSummary['range'] = '7d',
): UsageSummary {
  const usd = rows.reduce((sum, each) => sum + each.cost.usd, 0);
  const input = rows.reduce((sum, each) => sum + each.tokens.input, 0);
  return {
    range,
    filter: {},
    outside: true,
    tokens: { ...NO_TOKENS, input },
    cost: { ...NO_COST, usd },
    sessions: 4,
    turns: 9,
    tools: [],
    buckets: [],
    breakdown: { by, rows },
    plans: null,
    choices: { tools: [], projects: [], accounts: [] },
  };
}

describe('breakdownLines', () => {
  const rows = [
    row('cheap-but-big', 1, 9000),
    row('dear', 3, 1000, { tools: ['codex', 'claude'] }),
    row('unpriced', 0, 500),
  ];

  it('orders by what the view counts, with shares of the whole', () => {
    const byCost = breakdownLines(summary('model', rows), 'cost');
    expect(byCost.map((line) => [line.name, line.cost, line.share])).toEqual([
      ['dear', '$3.00', '75%'],
      ['cheap-but-big', '$1.00', '25%'],
      ['unpriced', 'Unpriced', '—'],
    ]);
    expect(byCost[0]?.detail).toBe('Codex, Claude Code');
    expect(byCost[0]?.color).toBe('chart-2');
    expect(byCost.map((line) => line.bar)).toEqual([1, 1 / 3, 0]);
    const byTokens = breakdownLines(summary('model', rows), 'tokens');
    expect(byTokens.map((line) => [line.name, line.share])).toEqual([
      ['cheap-but-big', '85.7%'],
      ['dear', '9.5%'],
      ['unpriced', '4.8%'],
    ]);
  });

  it('keeps days newest first, named as the chart names them', () => {
    const days = [
      row('2026-12-10T12:00:00.000Z', 1, 10),
      row('2026-12-09T12:00:00.000Z', 5, 50),
    ];
    const lines = breakdownLines(summary('day', days), 'cost');
    expect(lines.map((line) => [line.name, line.detail])).toEqual([
      ['Thu 10 Dec', '2 sessions'],
      ['Wed 9 Dec', '2 sessions'],
    ]);
    expect(columnHeading('day', true)).toBe('Hour');
  });

  it('says what each top run or chat is, and keeps the top fifty', () => {
    const top = Array.from({ length: 60 }, (_, at) =>
      row(`run:${at}`, at, 10, {
        session: { kind: 'run', project: at % 2 ? 'Game' : '' },
      }),
    );
    const lines = breakdownLines(summary('top', top), 'cost');
    expect(lines).toHaveLength(50);
    expect(lines[0]?.detail).toBe('Agent run · Claude Code · Game');
    expect(lines[1]?.detail).toBe('Agent run · Claude Code');
  });

  it('describes projects and accounts by their tools and sessions', () => {
    const project = row('p', 1, 10, {
      name: 'Game',
      tools: ['claude', 'codex'],
    });
    expect(
      breakdownLines(summary('project', [project]), 'cost')[0]?.detail,
    ).toBe('2 tools · 2 sessions');
    expect(
      breakdownLines(summary('account', [project]), 'cost')[0]?.detail,
    ).toBe('Claude Code, Codex · 2 sessions');
  });
});

describe('breakdownCsv', () => {
  it('writes the lines shown, unpriced cost left empty', () => {
    const shown = summary('model', [row('dear', 3, 1000), row('free', 0, 500)]);
    const csv = breakdownCsv(shown, breakdownLines(shown, 'cost'), 'cost');
    expect(csv.split('\r\n')).toEqual([
      'Model,Tools,Sessions,Cost (USD),Share of cost (%),Tokens,Input,Cache read,Cache write,Output,Reasoning',
      'dear,Claude Code,2,3,100,1000,1000,0,0,0,0',
      'free,Claude Code,2,,,500,500,0,0,0,0',
      '',
    ]);
  });

  it('quotes commas and quotes, and keeps formulas from running', () => {
    const shown = summary('top', [
      row('run:a', 1, 10, {
        name: '=HYPERLINK("http://x")',
        session: { kind: 'run', project: 'Work, home' },
      }),
      row('conversation:b', 0.5, 5, {
        name: '-1+2',
        session: { kind: 'conversation', project: '' },
      }),
    ]);
    const csv = breakdownCsv(shown, breakdownLines(shown, 'tokens'), 'tokens');
    expect(csv.split('\r\n').slice(0, 3)).toEqual([
      'Run or chat,Kind,Project,Tools,Sessions,Cost (USD),Share of tokens (%),Tokens,Input,Cache read,Cache write,Output,Reasoning',
      `"'=HYPERLINK(""http://x"")",Agent run,"Work, home",Claude Code,2,1,66.7,10,10,0,0,0,0`,
      "'-1+2,Chat,,Claude Code,2,0.5,33.3,5,5,0,0,0,0",
    ]);
  });

  it('writes days as dates a spreadsheet reads', () => {
    const days = summary('day', [row('2026-12-11T12:00:00.000Z', 1, 10)]);
    expect(
      breakdownCsv(days, breakdownLines(days, 'cost'), 'cost').split('\r\n')[1],
    ).toMatch(/^2026-12-11,/);
    const hours = summary(
      'day',
      [row('2026-12-11T12:00:00.000Z', 1, 10)],
      '24h',
    );
    expect(
      breakdownCsv(hours, breakdownLines(hours, 'cost'), 'cost').split(
        '\r\n',
      )[1],
    ).toMatch(/^2026-12-11 \d\d:00,/);
  });
});
