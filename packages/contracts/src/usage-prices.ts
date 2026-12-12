import { z } from 'zod';
import type { UsageTokens, UsageTool } from './usage.ts';

/*
 * What tokens would have cost at API prices. AI runs on subscriptions, so
 * nothing here is billed: it says what the work is worth. Prices come
 * from a table the host keeps current (`apps/host/src/usage/prices/`);
 * this file only works them out, the same way for host, app and tests.
 */

/** Dollars per token, as price tables give them. */
const PerToken = z.number().nonnegative().max(1);

/**
 * What one token of each type costs. A table that gives no cache price
 * leaves it out: cache reads and writes then cost as much as input.
 */
export const TokenRates = z.object({
  input: PerToken,
  output: PerToken,
  cacheRead: PerToken.optional(),
  cacheWrite: PerToken.optional(),
});
export type TokenRates = z.infer<typeof TokenRates>;

/** Most long-context tiers a model has; real tables have one or two. */
export const MAX_PRICE_TIERS = 4;

/**
 * A model's prices. `tiers` are the higher prices of a request whose
 * prompt (input and cache, read and written) is over `above` tokens.
 */
export const ModelPrice = TokenRates.extend({
  tiers: z
    .array(TokenRates.extend({ above: z.number().int().positive() }))
    .max(MAX_PRICE_TIERS)
    .optional(),
});
export type ModelPrice = z.infer<typeof ModelPrice>;

/** Model names, lower case, to their prices. */
export type PriceList = ReadonlyMap<string, ModelPrice>;

/** What some tokens would have cost: in dollars, or why there is no price. */
export type UsagePrice =
  | {
      kind: 'priced';
      usd: number;
      /** What reading the cache saved against sending it as input. */
      cacheSavingsUsd: number;
    }
  /** The table has no price for the model, so no cost is guessed. */
  | { kind: 'unpriced' }
  /** A model on this computer: free. */
  | { kind: 'local' };

/** Most characters of a model name looked up. */
const MAX_NAME = 100;

/**
 * The names `model` may go by in a price table, most exact first: as
 * given, without a provider (`anthropic/`), a mode (`[1m]`) or a date
 * (`-20251101`), and with dots as dashes (`claude-sonnet-4.5`).
 */
export function priceNames(model: string): string[] {
  const names: string[] = [];
  const add = (name: string) => {
    if (name && !names.includes(name)) names.push(name);
  };
  let name = model.trim().toLowerCase().slice(0, MAX_NAME);
  add(name);
  const slash = name.lastIndexOf('/');
  if (slash >= 0) name = name.slice(slash + 1);
  const bracket = name.indexOf('[');
  if (bracket > 0) name = name.slice(0, bracket);
  add(name);
  const undated = name.replace(/[-@](\d{8}|\d{4}-\d{2}-\d{2})$/, '');
  add(undated);
  add(undated.replaceAll('.', '-'));
  return names;
}

/** A model's prices, under any name it may go by; undefined for none. */
export function findPrice(
  list: PriceList,
  model: string | null,
): ModelPrice | undefined {
  if (model === null) return undefined;
  for (const name of priceNames(model)) {
    const price = list.get(name);
    if (price) return price;
  }
  return undefined;
}

/** The prompt a request sent: input and cache, read and written. */
function promptTokens(tokens: UsageTokens): number {
  return tokens.input + tokens.cacheRead + tokens.cacheWrite;
}

/** The rates for a request of `prompt` tokens: its highest tier, or base. */
function ratesFor(price: ModelPrice, prompt: number): TokenRates {
  let rates: TokenRates = price;
  let above = 0;
  for (const tier of price.tiers ?? [])
    if (prompt > tier.above && tier.above > above) {
      above = tier.above;
      rates = {
        input: tier.input,
        output: tier.output,
        cacheRead: tier.cacheRead ?? price.cacheRead,
        cacheWrite: tier.cacheWrite ?? price.cacheWrite,
      };
    }
  return rates;
}

export interface PricedTokens {
  tool: UsageTool;
  model: string | null;
  tokens: UsageTokens;
}

/**
 * What `tokens` would have cost at API prices. Long-context tiers apply
 * only when the tokens are one request's (`perRequest`): summed over
 * several requests, the prompt's size says nothing about any of them, so
 * the base prices apply. Reasoning is part of output and not paid twice.
 */
export function priceUsage(
  list: PriceList,
  { tool, model, tokens }: PricedTokens,
  { perRequest = false }: { perRequest?: boolean } = {},
): UsagePrice {
  if (tool === 'local') return { kind: 'local' };
  const price = findPrice(list, model);
  if (!price) return { kind: 'unpriced' };
  const rates = perRequest ? ratesFor(price, promptTokens(tokens)) : price;
  const cacheRead = rates.cacheRead ?? rates.input;
  const cacheWrite = rates.cacheWrite ?? rates.input;
  return {
    kind: 'priced',
    usd:
      tokens.input * rates.input +
      tokens.cacheRead * cacheRead +
      tokens.cacheWrite * cacheWrite +
      tokens.output * rates.output,
    cacheSavingsUsd: Math.max(0, tokens.cacheRead * (rates.input - cacheRead)),
  };
}

const Count = z.number().int().nonnegative();
const Usd = z.number().nonnegative();

/**
 * What usage would have cost at API prices, with how many of its tokens
 * had a price. Tokens of models with no price and of local models are
 * counted apart, never as $0.
 */
export const UsageCost = z.object({
  usd: Usd,
  cacheSavingsUsd: Usd,
  /** Tokens with a price, from the table or from the tool itself. */
  pricedTokens: Count,
  /** Tokens of models the table has no price for. */
  unpricedTokens: Count,
  /** Tokens of models on this computer, which cost nothing. */
  localTokens: Count,
});
export type UsageCost = z.infer<typeof UsageCost>;

export const NO_COST: UsageCost = {
  usd: 0,
  cacheSavingsUsd: 0,
  pricedTokens: 0,
  unpricedTokens: 0,
  localTokens: 0,
};

/** The tokens one tool and model spent, and what the tool said it cost. */
export interface ModelUsage extends PricedTokens {
  /** What the tool itself said, where it did; null when it said nothing. */
  costUsd: number | null;
}

/**
 * What several models' usage would have cost. Each is priced from the
 * table; one the table does not know is priced at what its tool said it
 * cost (Claude Code says), and is unpriced only when the tool said nothing.
 */
export function priceTotals(
  list: PriceList,
  usage: readonly ModelUsage[],
): UsageCost {
  const cost = { ...NO_COST };
  for (const each of usage) {
    const { input, cacheRead, cacheWrite, output } = each.tokens;
    const tokens = input + cacheRead + cacheWrite + output;
    const price = priceUsage(list, each);
    if (price.kind === 'local') cost.localTokens += tokens;
    else if (price.kind === 'priced') {
      cost.usd += price.usd;
      cost.cacheSavingsUsd += price.cacheSavingsUsd;
      cost.pricedTokens += tokens;
    } else if (each.costUsd !== null) {
      cost.usd += each.costUsd;
      cost.pricedTokens += tokens;
    } else cost.unpricedTokens += tokens;
  }
  return cost;
}

/** Where the prices in use came from, as Settings › AI › Usage shows it. */
export const PriceTableStatus = z.object({
  /** `bundled`: the table that came with the app; `downloaded`: a newer one. */
  source: z.enum(['bundled', 'downloaded']),
  /** When the table in use was fetched from its source. */
  updatedAt: z.iso.datetime(),
  /** Models it prices. */
  models: Count,
  /** When the host last tried to get a newer table; null for not yet. */
  checkedAt: z.iso.datetime().nullable(),
  /** Why that last try failed; null when it worked or none was made. */
  error: z.string().max(300).nullable(),
  /** True while a try is under way. */
  refreshing: z.boolean(),
});
export type PriceTableStatus = z.infer<typeof PriceTableStatus>;
