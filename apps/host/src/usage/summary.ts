import {
  NO_TOKENS,
  priceTotals,
  totalTokens,
  usageBuckets,
  type ModelUsage,
  type PriceList,
  type UsageBucket,
  type UsageRange,
  type UsageSummary,
  type UsageTokens,
  type UsageTool,
  type UsageToolTotals,
} from '@ariadne/contracts';
import type { WorkspaceDb } from '../db/index.ts';

/** One tool and model's sums in one bucket, as the query gives them. */
interface SliceSums {
  bucket: number;
  tool: UsageTool;
  model: string;
  input: number;
  cacheRead: number;
  cacheWrite: number;
  output: number;
  reasoning: number;
  costUsd: number | null;
  withCost: number;
  turns: number;
}

/** Sums that add up, keyed by tool and model. */
interface Sums {
  tool: UsageTool;
  model: string;
  tokens: UsageTokens;
  costUsd: number;
  withCost: number;
  turns: number;
}

export interface SummaryOptions {
  db: WorkspaceDb;
  prices: PriceList;
  range: UsageRange;
  now: Date;
}

/**
 * What every run and answer spent over `range`: in total, per tool and per
 * bucket of the chart. Reads the sums per quarter of an hour
 * (`usage_slices`), never the entries, so a year of heavy use answers in
 * a few milliseconds.
 */
export function usageSummary({
  db,
  prices,
  range,
  now,
}: SummaryOptions): UsageSummary {
  const spans = usageBuckets(range, now);
  const from = spans[0]?.start ?? now.toISOString();
  const to = spans.at(-1)?.end ?? from;
  const slices = sliceSums(db, spans);
  const byBucket = spans.map((): SliceSums[] => []);
  for (const slice of slices) byBucket[slice.bucket]?.push(slice);
  const perModel = addUp(slices);
  // Whether a tool's own cost stands in for a missing price is decided
  // over the whole range, so the bars add up to the total.
  const reportedCost = new Set(
    perModel
      .filter((sums) => sums.withCost === sums.turns)
      .map((sums) => keyOf(sums)),
  );
  const sessions = sessionCounts(db, from, to);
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
    tokens: tokensOf(perModel),
    cost: priceTotals(prices, perModel.map(modelUsage)),
    sessions: sessions.total,
    turns: perModel.reduce((sum, each) => sum + each.turns, 0),
    tools,
    buckets,
  };
}

/** Each bucket's sums per tool and model, from the quarters inside it. */
function sliceSums(
  db: WorkspaceDb,
  spans: readonly { start: string; end: string }[],
): SliceSums[] {
  if (spans.length === 0) return [];
  const values = spans.map(() => '(?, ?, ?)').join(', ');
  return db.$client
    .prepare(
      `WITH bucket(at, start, end) AS (VALUES ${values})
       SELECT bucket.at AS bucket, slice.tool AS tool, slice.model AS model,
         sum(slice.input) AS input, sum(slice.cache_read) AS cacheRead,
         sum(slice.cache_write) AS cacheWrite, sum(slice.output) AS output,
         sum(slice.reasoning) AS reasoning, sum(slice.cost_usd) AS costUsd,
         sum(slice.with_cost) AS withCost, sum(slice.turns) AS turns
       FROM bucket JOIN usage_slices AS slice
         ON slice.start >= bucket.start AND slice.start < bucket.end
       GROUP BY bucket.at, slice.tool, slice.model`,
    )
    .all(
      ...spans.flatMap((span, at) => [at, span.start, span.end]),
    ) as SliceSums[];
}

/** Sessions that spent tokens between `from` and `to`: per tool and in all. */
function sessionCounts(db: WorkspaceDb, from: string, to: string) {
  const rows = db.$client
    .prepare(
      `SELECT tool, count(DISTINCT session) AS sessions
       FROM usage_session_slices WHERE start >= ? AND start < ?
       GROUP BY tool`,
    )
    .all(from, to) as { tool: UsageTool; sessions: number }[];
  // A conversation that changed tools counts once in all.
  const total = db.$client
    .prepare(
      `SELECT count(DISTINCT session) AS sessions
       FROM usage_session_slices WHERE start >= ? AND start < ?`,
    )
    .get(from, to) as { sessions: number } | undefined;
  return {
    byTool: new Map(rows.map((row) => [row.tool, row.sessions])),
    total: total?.sessions ?? 0,
  };
}

/** The slices' sums per tool and model, over every bucket. */
function addUp(slices: readonly SliceSums[]): Sums[] {
  const sums = new Map<string, Sums>();
  for (const slice of slices) {
    const key = keyOf(slice);
    const into = sums.get(key) ?? {
      tool: slice.tool,
      model: slice.model,
      tokens: { ...NO_TOKENS },
      costUsd: 0,
      withCost: 0,
      turns: 0,
    };
    into.tokens.input += slice.input;
    into.tokens.cacheRead += slice.cacheRead;
    into.tokens.cacheWrite += slice.cacheWrite;
    into.tokens.output += slice.output;
    into.tokens.reasoning += slice.reasoning;
    into.costUsd += slice.costUsd ?? 0;
    into.withCost += slice.withCost;
    into.turns += slice.turns;
    sums.set(key, into);
  }
  return [...sums.values()];
}

const keyOf = ({ tool, model }: { tool: UsageTool; model: string }) =>
  JSON.stringify([tool, model]);

function groupBy<T, K>(items: readonly T[], key: (item: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}

function tokensOf(sums: readonly Sums[]): UsageTokens {
  const tokens = { ...NO_TOKENS };
  for (const each of sums)
    for (const type of Object.keys(tokens) as (keyof UsageTokens)[])
      tokens[type] += each.tokens[type];
  return tokens;
}

function tokensOfSlice(slice: SliceSums): number {
  return slice.input + slice.cacheRead + slice.cacheWrite + slice.output;
}

/**
 * Priced as the tool said only when it said what every turn cost: a part
 * is no price (as `UsageStore` costs a run).
 */
function modelUsage(sums: Sums): ModelUsage {
  return {
    tool: sums.tool,
    model: sums.model === '' ? null : sums.model,
    tokens: sums.tokens,
    costUsd: sums.withCost === sums.turns ? sums.costUsd : null,
  };
}

function sliceUsage(
  slice: SliceSums,
  reportedCost: ReadonlySet<string>,
): ModelUsage {
  const { input, cacheRead, cacheWrite, output, reasoning } = slice;
  return {
    tool: slice.tool,
    model: slice.model === '' ? null : slice.model,
    tokens: { input, cacheRead, cacheWrite, output, reasoning },
    costUsd: reportedCost.has(keyOf(slice)) ? (slice.costUsd ?? 0) : null,
  };
}
