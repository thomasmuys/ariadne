import { z } from 'zod';
import {
  UsageBreakdown,
  UsageBreakdownBy,
  UsageChoices,
  UsageFilter,
} from './usage-breakdown.ts';
import { UsagePlans } from './usage-plans.ts';
import { UsageCost } from './usage-prices.ts';
import { UsageTokens, UsageTool } from './usage.ts';

/*
 * The Usage view's numbers: what every run and answer spent over a span
 * of time, in total, per tool, and per day (per hour for the last day),
 * worked out by the host from its sums per quarter of an hour.
 */

/** How far back the Usage view looks. */
export const UsageRange = z.enum(['24h', '7d', '30d', '90d']);
export type UsageRange = z.infer<typeof UsageRange>;

export const USAGE_RANGES = UsageRange.options;

/** How long each range is in days; the last 24 hours count as one. */
const RANGE_DAYS: Record<UsageRange, number> = {
  '24h': 1,
  '7d': 7,
  '30d': 30,
  '90d': 90,
};

const HOUR_MS = 3_600_000;
const QUARTER_MS = 15 * 60_000;

/** Where a span of time starts and ends, as `toISOString` writes them. */
export interface UsageBucketSpan {
  start: string;
  end: string;
}

/**
 * The buckets the chart draws for `range`, oldest first, in this
 * computer's time: the last 24 hours by the hour (the first from 24 hours
 * ago, to the quarter hour), the others by the day,
 * today last. Each ends where the next starts, and the last at its own end
 * (the next hour, tomorrow's midnight), as nothing was spent after now.
 */
export function usageBuckets(
  range: UsageRange,
  now: Date = new Date(),
): UsageBucketSpan[] {
  const starts: Date[] = [];
  if (range === '24h') {
    const hour = new Date(now);
    hour.setMinutes(0, 0, 0);
    // A first, partial bar reaches back a whole day from now, to the
    // quarter hour, as the last bar is the partial hour now.
    starts.push(
      new Date(
        Math.floor(now.getTime() / QUARTER_MS) * QUARTER_MS - 24 * HOUR_MS,
      ),
    );
    for (let back = 23; back >= -1; back -= 1)
      starts.push(new Date(hour.getTime() - back * HOUR_MS));
  } else {
    const days = RANGE_DAYS[range];
    for (let back = days - 1; back >= -1; back -= 1)
      starts.push(
        new Date(now.getFullYear(), now.getMonth(), now.getDate() - back),
      );
  }
  return starts.slice(0, -1).map((start, at) => ({
    start: start.toISOString(),
    end: (starts[at + 1] ?? start).toISOString(),
  }));
}

const Count = z.number().int().nonnegative();

/** What one tool spent over the range. */
export const UsageToolTotals = z.object({
  tool: UsageTool,
  tokens: UsageTokens,
  cost: UsageCost,
  /** Runs, conversations and sessions of its own that spent tokens. */
  sessions: Count,
});
export type UsageToolTotals = z.infer<typeof UsageToolTotals>;

/** What one tool spent in one bucket: its tokens and their cost in dollars. */
export const UsageBucketTool = z.object({
  tool: UsageTool,
  tokens: Count,
  /** At API prices; tokens with no price add nothing. */
  usd: z.number().nonnegative(),
});
export type UsageBucketTool = z.infer<typeof UsageBucketTool>;

export const UsageBucket = z.object({
  start: z.iso.datetime(),
  end: z.iso.datetime(),
  /** Only the tools that spent something in it. */
  tools: z.array(UsageBucketTool).max(UsageTool.options.length),
});
export type UsageBucket = z.infer<typeof UsageBucket>;

export const UsageSummary = z.object({
  range: UsageRange,
  /** What it counts: the filter asked for. */
  filter: UsageFilter,
  /**
   * Whether use outside Ariadne is counted (Settings › Usage); when not,
   * only work done in Ariadne is, whatever the filter says.
   */
  outside: z.boolean(),
  tokens: UsageTokens,
  cost: UsageCost,
  /** Runs, conversations and tools' own sessions that spent tokens. */
  sessions: Count,
  /** Model turns recorded. */
  turns: Count,
  /** Every tool that spent something, the most tokens first. */
  tools: z.array(UsageToolTotals).max(UsageTool.options.length),
  /** Every bucket of the range, oldest first, empty ones included. */
  buckets: z.array(UsageBucket).max(100),
  /** A row per model, project, tool, account or day, or the top sessions. */
  breakdown: UsageBreakdown,
  /** What the filter menus offer. */
  choices: UsageChoices,
  /**
   * This month's use next to its plans' prices; null when no account the
   * filters pick has a price, or a project is picked (plans are per account).
   */
  plans: UsagePlans.nullable(),
});
export type UsageSummary = z.infer<typeof UsageSummary>;

export const UsageSummaryMethods = {
  /**
   * What every run and answer spent over the range, for the Usage view:
   * all of it, or what `filter` picks, with a breakdown `by` model (the
   * default), project, tool, account, day, or top runs and chats.
   */
  'usage.summary': {
    params: z.object({
      range: UsageRange,
      filter: UsageFilter.optional(),
      by: UsageBreakdownBy.optional(),
    }),
    result: UsageSummary,
  },
} as const;

export const UsageSummaryEvents = [
  /**
   * Tokens were spent: a summary asked for before may be out of date. Sent
   * to every client as each model turn is recorded.
   */
  z.object({
    type: z.literal('event'),
    event: z.literal('usage.spent'),
    data: z.object({ at: z.iso.datetime() }),
  }),
] as const;
