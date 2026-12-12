import {
  NO_TOKENS,
  type ModelUsage,
  type UsageFilter,
  type UsageTokens,
  type UsageTool,
} from '@ariadne/contracts';

/*
 * What the Usage view's queries share: the filter as SQL over
 * `usage_slices` and `usage_session_slices`, and their sums per tool and
 * model, priced as the whole range decides.
 */

/** A tool and model's sums, as a query over the slices gives them. */
export interface SliceSums {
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

/** The sums' columns, for a query that groups the slices. */
export const SUM_COLUMNS = `sum(slice.input) AS input,
  sum(slice.cache_read) AS cacheRead, sum(slice.cache_write) AS cacheWrite,
  sum(slice.output) AS output, sum(slice.reasoning) AS reasoning,
  sum(slice.cost_usd) AS costUsd, sum(slice.with_cost) AS withCost,
  sum(slice.turns) AS turns`;

/** A SQL condition on the slices (as `slice`) and the values it takes. */
export interface Where {
  sql: string;
  values: (string | number)[];
}

/**
 * The slices in `from`..`to` that `filter` picks; only work done in
 * Ariadne unless use `outside` it is counted.
 */
export function sliceWhere(
  from: string,
  to: string,
  filter: UsageFilter,
  outside: boolean,
): Where {
  const parts = ['slice.start >= ?', 'slice.start < ?'];
  const values: string[] = [from, to];
  const source = outside ? filter.source : 'ariadne';
  if (source !== undefined) {
    parts.push('slice.source = ?');
    values.push(source);
  }
  if (filter.tool !== undefined) {
    parts.push('slice.tool = ?');
    values.push(filter.tool);
  }
  if (filter.project !== undefined) {
    parts.push('slice.project = ?');
    values.push(filter.project ?? '');
  }
  if (filter.account !== undefined) {
    parts.push('slice.account = ?');
    values.push(filter.account ?? '');
  }
  return { sql: parts.join(' AND '), values };
}

/** Sums of one tool and model that add up. */
export interface Sums {
  tool: UsageTool;
  model: string;
  tokens: UsageTokens;
  costUsd: number;
  withCost: number;
  turns: number;
}

const keyOf = ({ tool, model }: { tool: UsageTool; model: string }) =>
  JSON.stringify([tool, model]);

/** The slices' sums per tool and model. */
export function addUp(slices: readonly SliceSums[]): Sums[] {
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

/**
 * The tools and models whose own cost stands in for a missing price: only
 * those that said what every turn over the whole range cost, so every
 * part adds up to the total.
 */
export function reportedCosts(perModel: readonly Sums[]): Set<string> {
  return new Set(
    perModel
      .filter((sums) => sums.withCost === sums.turns)
      .map((sums) => keyOf(sums)),
  );
}

export function groupBy<T, K>(
  items: readonly T[],
  key: (item: T) => K,
): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}

export function tokensOf(sums: readonly Sums[]): UsageTokens {
  const tokens = { ...NO_TOKENS };
  for (const each of sums)
    for (const type of Object.keys(tokens) as (keyof UsageTokens)[])
      tokens[type] += each.tokens[type];
  return tokens;
}

/**
 * Priced as the tool said only when it said what every turn cost: a part
 * is no price (as `UsageStore` costs a run).
 */
export function modelUsage(sums: Sums): ModelUsage {
  return {
    tool: sums.tool,
    model: sums.model === '' ? null : sums.model,
    tokens: sums.tokens,
    costUsd: sums.withCost === sums.turns ? sums.costUsd : null,
  };
}

/** A part of the range's sums, priced as the whole range decides. */
export function sliceUsage(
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
