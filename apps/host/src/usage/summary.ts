import {
  priceTotals,
  type PlanPrices,
  totalTokens,
  usageBuckets,
  type PriceList,
  type UsageBreakdownBy,
  type UsageBucket,
  type UsageFilter,
  type UsageRange,
  type UsageSummary,
  type UsageTool,
  type UsageToolTotals,
} from '@ariadne/contracts';
import type { WorkspaceDb } from '../db/index.ts';
import { usageBreakdown, usageChoices, type AccountName } from './breakdown.ts';
import { monthPlans } from './plans.ts';
import {
  addUp,
  groupBy,
  modelUsage,
  reportedCosts,
  sliceUsage,
  sliceWhere,
  SUM_COLUMNS,
  tokensOf,
  type SliceSums,
  type Where,
} from './slices.ts';

/** One tool and model's sums in one bucket, as the query gives them. */
interface BucketSums extends SliceSums {
  bucket: number;
}

export interface SummaryOptions {
  db: WorkspaceDb;
  prices: PriceList;
  range: UsageRange;
  filter: UsageFilter;
  by: UsageBreakdownBy;
  now: Date;
  accountName: AccountName;
  /** Whether use outside Ariadne is counted. */
  outside: boolean;
  /** Each account's plan price per month. */
  plans: PlanPrices;
}

/**
 * What every run and answer `filter` picks spent over `range`: in total,
 * per tool, per bucket of the chart and per row of the breakdown `by`,
 * with what the filter menus offer. Reads the sums per quarter of an hour
 * (`usage_slices`), never the entries, so a year of heavy use answers in
 * a few milliseconds.
 */
export function usageSummary({
  db,
  prices,
  range,
  filter,
  by,
  now,
  accountName,
  outside,
  plans,
}: SummaryOptions): UsageSummary {
  const spans = usageBuckets(range, now);
  const from = spans[0]?.start ?? now.toISOString();
  const to = spans.at(-1)?.end ?? from;
  const where = sliceWhere(from, to, filter, outside);
  const slices = sliceSums(db, spans, where);
  const byBucket = spans.map((): BucketSums[] => []);
  for (const slice of slices) byBucket[slice.bucket]?.push(slice);
  const perModel = addUp(slices);
  // Whether a tool's own cost stands in for a missing price is decided
  // over the whole range, so the bars and rows add up to the total.
  const reportedCost = reportedCosts(perModel);
  const sessions = sessionCounts(db, where);
  const tools = [...groupBy(perModel, (sums) => sums.tool)]
    .map(([tool, models]): UsageToolTotals => ({
      tool,
      tokens: tokensOf(models),
      cost: priceTotals(prices, models.map(modelUsage)),
      sessions: sessions.byTool.get(tool) ?? 0,
    }))
    .sort((a, b) => totalTokens(b.tokens) - totalTokens(a.tokens));
  const buckets = spans.map((span, at): UsageBucket => ({
    ...span,
    tools: [...groupBy(byBucket[at] ?? [], (slice) => slice.tool)].map(
      ([tool, models]) => ({
        tool,
        tokens: models.reduce((sum, each) => sum + tokensOfSlice(each), 0),
        usd: priceTotals(
          prices,
          models.map((slice) => sliceUsage(slice, reportedCost)),
        ).usd,
      }),
    ),
  }));
  return {
    range,
    filter,
    outside,
    tokens: tokensOf(perModel),
    cost: priceTotals(prices, perModel.map(modelUsage)),
    sessions: sessions.total,
    turns: perModel.reduce((sum, each) => sum + each.turns, 0),
    tools,
    buckets,
    breakdown: {
      by,
      rows: usageBreakdown({
        db,
        prices,
        by,
        where,
        spans,
        byBucket,
        reportedCost,
        accountName,
      }),
    },
    choices: usageChoices({ db, from, to, filter, accountName, outside }),
    plans: monthPlans({ db, prices, plans, filter, outside, now }),
  };
}

/** Each bucket's sums per tool and model, from the quarters inside it. */
function sliceSums(
  db: WorkspaceDb,
  spans: readonly { start: string; end: string }[],
  where: Where,
): BucketSums[] {
  if (spans.length === 0) return [];
  const values = spans.map(() => '(?, ?, ?)').join(', ');
  return db.$client
    .prepare(
      `WITH bucket(at, start, end) AS (VALUES ${values})
       SELECT bucket.at AS bucket, slice.tool AS tool, slice.model AS model,
         ${SUM_COLUMNS}
       FROM bucket JOIN usage_slices AS slice
         ON slice.start >= bucket.start AND slice.start < bucket.end
       WHERE ${where.sql}
       GROUP BY bucket.at, slice.tool, slice.model`,
    )
    .all(
      ...spans.flatMap((span, at) => [at, span.start, span.end]),
      ...where.values,
    ) as BucketSums[];
}

/** Sessions that spent the tokens `where` picks: per tool and in all. */
function sessionCounts(db: WorkspaceDb, where: Where) {
  const rows = db.$client
    .prepare(
      `SELECT slice.tool AS tool, count(DISTINCT slice.session) AS sessions
       FROM usage_session_slices AS slice WHERE ${where.sql}
       GROUP BY slice.tool`,
    )
    .all(...where.values) as { tool: UsageTool; sessions: number }[];
  // A conversation that changed tools counts once in all.
  const total = db.$client
    .prepare(
      `SELECT count(DISTINCT slice.session) AS sessions
       FROM usage_session_slices AS slice WHERE ${where.sql}`,
    )
    .get(...where.values) as { sessions: number } | undefined;
  return {
    byTool: new Map(rows.map((row) => [row.tool, row.sessions])),
    total: total?.sessions ?? 0,
  };
}

function tokensOfSlice(slice: SliceSums): number {
  return slice.input + slice.cacheRead + slice.cacheWrite + slice.output;
}
