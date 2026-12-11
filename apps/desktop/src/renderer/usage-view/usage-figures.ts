import { plural } from '../plural.ts';
import {
  planRatio,
  totalTokens,
  usageToolName,
  UsageTool,
  type UsageCost,
  type UsagePlans,
  type UsageRange,
  type UsageSummary,
} from '@ariadne/contracts';
import type { ChartData, ChartSeries } from '../chart/stacked-bars.ts';
import { usd } from '../usage/usage-text.ts';

/*
 * What the Usage view says about a summary from the host, worked out apart
 * from the DOM: the big number, a row per tool, the chart's bars and the
 * totals, in cost or in tokens.
 */

/** What the view counts in: dollars at API prices, or tokens. */
export type UsageTab = 'cost' | 'tokens';

/** The view's tabs: counting in cost or tokens, or the plans' limits. */
export type ViewTab = UsageTab | 'limits';
export const VIEW_TABS: readonly ViewTab[] = ['cost', 'tokens', 'limits'];

export const TAB_LABELS: Record<ViewTab, string> = {
  cost: 'Cost',
  tokens: 'Tokens',
  limits: 'Limits',
};

export const RANGE_LABELS: Record<UsageRange, string> = {
  '24h': '24 hours',
  '7d': '7 days',
  '30d': '30 days',
  '90d': '90 days',
};

/** The range in a sentence: "in the last 30 days". */
const RANGE_WORDS: Record<UsageRange, string> = {
  '24h': 'in the last 24 hours',
  '7d': 'in the last 7 days',
  '30d': 'in the last 30 days',
  '90d': 'in the last 90 days',
};

/** What the empty state says when nothing was spent in `range`. */
export function emptyText(range: UsageRange, filtered = false): string {
  return filtered
    ? `No AI work ${RANGE_WORDS[range]} for these filters.`
    : `No AI work ${RANGE_WORDS[range]}. Agent runs and chats count here as they work.`;
}

/**
 * Each tool's colour role, by its place in the list of tools: a tool keeps
 * its colour whichever others show.
 */
export const TOOL_COLORS = Object.fromEntries(
  UsageTool.options.map((tool, at) => [tool, `chart-${at + 1}`]),
) as Record<UsageTool, string>;

const shortCount = new Intl.NumberFormat('en', {
  notation: 'compact',
  maximumSignificantDigits: 3,
});

/** A count of tokens to three figures: 950, 12.3K, 4.73B. */
export function tokensShort(count: number): string {
  return shortCount.format(count);
}

export const percent = new Intl.NumberFormat('en', {
  style: 'percent',
  maximumFractionDigits: 1,
});

/** Dollars where any token had a price; else why there is no figure. */
export function costFigure(cost: UsageCost): string {
  if (cost.pricedTokens > 0 || cost.unpricedTokens + cost.localTokens === 0)
    return usd(cost.usd);
  return cost.unpricedTokens > 0 ? 'Unpriced' : 'Local';
}

export interface ToolRow {
  tool: UsageTool;
  name: string;
  color: string;
  sessions: string;
  /** Its cost or its tokens, as the tab counts. */
  value: string;
  /** Its share of the whole, 0 to 1, for the bar. */
  share: number;
  /** Its share in words, and the other measure: `40.8% of cost · 2.91B tokens`. */
  detail: string;
}

export interface Figure {
  label: string;
  value: string;
  /** A line under the value, such as `95.6% of input`; '' for none. */
  note: string;
}

export interface TokenPart {
  label: string;
  value: number;
  color: string;
}

export interface UsageFigures {
  /** The big number. */
  headline: string;
  /** What it is, then the other measure and the sessions. */
  subline: string;
  tools: ToolRow[];
  chartTitle: string;
  chart: ChartData;
  /** The table's heading over the chart's columns. */
  columnHeading: string;
  totals: Figure[];
  types: TokenPart[];
  /** Tokens the cost leaves out, in words; '' when none. */
  costNote: string;
  /** This month's use beside the plans' prices; '' for none. */
  plans: string;
}

const DAY = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const SHORT_DAY = new Intl.DateTimeFormat('en-GB', {
  day: 'numeric',
  month: 'short',
});
const HOUR = new Intl.DateTimeFormat(undefined, {
  hour: 'numeric',
  minute: '2-digit',
});

/** A bucket's day, or its day and hour: `Thu 10 Dec, 09:00`. */
export function bucketLabel(start: string, hourly: boolean): string {
  const date = new Date(start);
  return hourly
    ? `${DAY.format(date)}, ${HOUR.format(date)}`
    : DAY.format(date);
}

/** What the cost leaves out: tokens without a price, and local models. */
function costNote(cost: UsageCost): string {
  const parts: string[] = [];
  if (cost.unpricedTokens > 0)
    parts.push(
      `${tokensShort(cost.unpricedTokens)} tokens are unpriced: Ariadne has no price for their model.`,
    );
  if (cost.localTokens > 0)
    parts.push(
      `${tokensShort(cost.localTokens)} tokens ran on a model on this computer, which costs nothing.`,
    );
  return parts.join(' ');
}

const ratio = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });

/**
 * This month's use at API prices beside what its plans cost: `$3,032.41
 * of API use this month on $300.00 of plans, 10.1× what they cost`.
 */
export function plansText(plans: UsagePlans): string {
  const one = plans.accounts === 1;
  const times = planRatio(plans);
  const worth =
    times === null
      ? ''
      : `, ${ratio.format(times)}× what ${one ? 'it costs' : 'they cost'}`;
  return `${usd(plans.cost.usd)} of API use this month on ${usd(plans.usd)} of ${one ? 'a plan' : 'plans'}${worth}`;
}

function toolRows(summary: UsageSummary, tab: UsageTab): ToolRow[] {
  const whole = tab === 'cost' ? summary.cost.usd : totalTokens(summary.tokens);
  // The largest first, in what the tab counts.
  const measure = (each: (typeof summary.tools)[number]) =>
    tab === 'cost' ? each.cost.usd : totalTokens(each.tokens);
  const tools = [...summary.tools].sort((a, b) => measure(b) - measure(a));
  return tools.map((each) => {
    const tokens = totalTokens(each.tokens);
    const part = tab === 'cost' ? each.cost.usd : tokens;
    const share = whole > 0 ? part / whole : 0;
    const shareText = `${percent.format(share)} of ${tab === 'cost' ? 'cost' : 'tokens'}`;
    const other =
      tab === 'cost'
        ? `${tokensShort(tokens)} tokens`
        : costFigure(each.cost) === 'Unpriced' ||
            costFigure(each.cost) === 'Local'
          ? costFigure(each.cost)
          : `${usd(each.cost.usd)} at API prices`;
    return {
      tool: each.tool,
      name: usageToolName(each.tool),
      color: TOOL_COLORS[each.tool],
      sessions: plural(each.sessions, 'session'),
      value: tab === 'cost' ? costFigure(each.cost) : tokensShort(tokens),
      share,
      detail: `${shareText} · ${other}`,
    };
  });
}

function chartData(summary: UsageSummary, tab: UsageTab): ChartData {
  // The series in the tools' own order, so colours and stacking never move.
  const tools = UsageTool.options.filter((tool) =>
    summary.tools.some((each) => each.tool === tool),
  );
  const series: ChartSeries[] = tools.map((tool) => ({
    label: usageToolName(tool),
    color: TOOL_COLORS[tool],
  }));
  const hourly = summary.range === '24h';
  const columns = summary.buckets.map((bucket) => {
    const start = new Date(bucket.start);
    return {
      label: bucketLabel(bucket.start, hourly),
      tick: hourly ? HOUR.format(start) : SHORT_DAY.format(start),
      values: tools.map((tool) => {
        const spent = bucket.tools.find((each) => each.tool === tool);
        if (!spent) return 0;
        return tab === 'cost' ? spent.usd : spent.tokens;
      }),
    };
  });
  return { series, columns };
}

function totals(summary: UsageSummary): Figure[] {
  const { input, cacheRead, cacheWrite, output, reasoning } = summary.tokens;
  const allInput = input + cacheRead + cacheWrite;
  return [
    {
      label: 'Processed tokens',
      value: tokensShort(totalTokens(summary.tokens)),
      note: '',
    },
    {
      label: 'Cached input',
      value: tokensShort(cacheRead),
      note:
        allInput > 0 ? `${percent.format(cacheRead / allInput)} of input` : '',
    },
    { label: 'Uncached input', value: tokensShort(input), note: '' },
    {
      label: 'Output',
      value: tokensShort(output),
      note: reasoning > 0 ? `incl. ${tokensShort(reasoning)} reasoning` : '',
    },
    {
      label: 'Cache savings',
      value: usd(summary.cost.cacheSavingsUsd),
      note: 'at API prices',
    },
  ];
}

/** Everything the view shows for `summary`, counted as `tab` says. */
export function usageFigures(
  summary: UsageSummary,
  tab: UsageTab,
): UsageFigures {
  const tokens = totalTokens(summary.tokens);
  const sessions = plural(summary.sessions, 'session');
  const every = summary.range === '24h' ? 'Hourly' : 'Daily';
  const { input, cacheRead, cacheWrite, output } = summary.tokens;
  return {
    headline: tab === 'cost' ? costFigure(summary.cost) : tokensShort(tokens),
    subline:
      tab === 'cost'
        ? `at API prices · ${tokensShort(tokens)} tokens · ${sessions}`
        : `tokens · ${costFigure(summary.cost)}${summary.cost.pricedTokens > 0 ? ' at API prices' : ''} · ${sessions}`,
    tools: toolRows(summary, tab),
    chartTitle:
      tab === 'cost' ? `${every} cost at API prices` : `${every} tokens`,
    chart: chartData(summary, tab),
    columnHeading: summary.range === '24h' ? 'Hour' : 'Day',
    totals: totals(summary),
    types: [
      { label: 'Input', value: input, color: 'chart-grey-2' },
      { label: 'Cache read', value: cacheRead, color: 'chart-grey-4' },
      { label: 'Cache write', value: cacheWrite, color: 'chart-grey-3' },
      { label: 'Output', value: output, color: 'chart-grey-1' },
    ],
    costNote: tab === 'cost' ? costNote(summary.cost) : '',
    plans: tab === 'cost' && summary.plans ? plansText(summary.plans) : '',
  };
}

/** The chart's values on its axis: `$300`, `1.2B`. */
export function axisValue(tab: UsageTab, value: number): string {
  if (tab === 'tokens') return tokensShort(value);
  return value >= 1000 || value === 0 || Number.isInteger(value)
    ? `$${tokensShort(value)}`
    : usd(value);
}

/** A bar's value in full, for its tooltip and the table. */
export function barValue(tab: UsageTab, value: number): string {
  return tab === 'cost' ? usd(value) : value.toLocaleString('en');
}
