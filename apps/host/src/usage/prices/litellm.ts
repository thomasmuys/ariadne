import type { ModelPrice, TokenRates } from '@ariadne/contracts';

/*
 * LiteLLM's price table (`model_prices_and_context_window.json`), the one
 * ccusage and tokscale price usage from, read into Ariadne's short form.
 * It comes from the network, so it is untrusted: its size, its number of
 * models and every price are capped, and anything odd is skipped.
 *
 * No imports but types: the desktop build runs this file as it is to
 * bundle a fresh snapshot (`apps/desktop/build.mjs`).
 */

/** Where the table is published; the host fetches it at most once a day. */
export const LITELLM_PRICES_URL =
  'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';

/** Larger than the table has ever been (5.6 MB in December 2026). */
export const MAX_TABLE_BYTES = 24 * 1024 * 1024;
/** Most models read; the table lists about 7,500. */
const MAX_MODELS = 20_000;
const MAX_NAME = 100;
const MAX_TIERS = 4;

/** Model modes whose prices are per token of text in and out. */
const TEXT_MODES = new Set(['chat', 'responses', 'completion']);
/**
 * Providers whose models also go by their name alone (`gemini/gemini-3-pro`
 * as `gemini-3-pro`), when the table has no entry by that name.
 */
const PLAIN_PROVIDERS = new Set(['anthropic', 'openai', 'gemini']);

/** A table that can't be used, and why. */
export class UnreadableTable extends Error {}

/** Ariadne's short table: model names, lower case, to prices. */
export type PriceEntries = Record<string, ModelPrice>;

/** A price per token, or undefined for anything that is not one. */
function perToken(value: unknown): number | undefined {
  return typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= 1
    ? value
    : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Rates from `entry`'s fields that end in `suffix` (`''` for base). */
function rates(
  entry: Record<string, unknown>,
  suffix: string,
  base?: TokenRates,
): TokenRates | undefined {
  const input = perToken(entry[`input_cost_per_token${suffix}`]);
  if (input === undefined) return undefined;
  const output =
    perToken(entry[`output_cost_per_token${suffix}`]) ?? base?.output;
  if (output === undefined) return undefined;
  const cacheRead =
    perToken(entry[`cache_read_input_token_cost${suffix}`]) ?? base?.cacheRead;
  const cacheWrite =
    perToken(entry[`cache_creation_input_token_cost${suffix}`]) ??
    base?.cacheWrite;
  return {
    input,
    output,
    ...(cacheRead === undefined ? {} : { cacheRead }),
    ...(cacheWrite === undefined ? {} : { cacheWrite }),
  };
}

/** `input_cost_per_token_above_200k_tokens` and its like, nothing more. */
const TIER_KEY = /^input_cost_per_token_above_(\d{1,4})k_tokens$/;

/** One model's prices, or undefined when it has no text prices. */
export function readModel(entry: unknown): ModelPrice | undefined {
  if (!isRecord(entry)) return undefined;
  const mode = entry['mode'];
  if (typeof mode === 'string' && !TEXT_MODES.has(mode)) return undefined;
  const base = rates(entry, '');
  if (!base) return undefined;
  const tiers: NonNullable<ModelPrice['tiers']> = [];
  for (const key of Object.keys(entry)) {
    const thousands = TIER_KEY.exec(key)?.[1];
    if (thousands === undefined || tiers.length >= MAX_TIERS) continue;
    const above = Number(thousands) * 1000;
    const tier = above > 0 && rates(entry, `_above_${thousands}k_tokens`, base);
    if (tier) tiers.push({ ...tier, above });
  }
  tiers.sort((a, b) => a.above - b.above);
  return tiers.length > 0 ? { ...base, tiers } : base;
}

/**
 * The short table from LiteLLM's JSON text. Throws `UnreadableTable`, saying why, when the
 * text is too large, is not JSON or prices no model at all.
 */
export function readLiteLlmPrices(text: string): PriceEntries {
  const data = parseTable(text);
  const prices = new Map<string, ModelPrice>();
  const plain = new Map<string, ModelPrice>();
  let read = 0;
  for (const [key, entry] of Object.entries(data)) {
    if (read++ >= MAX_MODELS) break;
    const name = nameOf(key);
    const price = name && readModel(entry);
    if (!name || !price) continue;
    (name.plain ? plain : prices).set(name.name, price);
  }
  for (const [name, price] of plain)
    if (!prices.has(name)) prices.set(name, price);
  if (prices.size === 0) throw new UnreadableTable('it prices no models');
  // A plain object without a prototype: `__proto__` is just a name here.
  const entries: PriceEntries = Object.create(null) as PriceEntries;
  for (const name of [...prices.keys()].sort())
    entries[name] = prices.get(name)!;
  return entries;
}

/** The table's text as an object of models, or why it is not one. */
function parseTable(text: string): Record<string, unknown> {
  if (text.length > MAX_TABLE_BYTES)
    throw new UnreadableTable('it is too large');
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    throw new UnreadableTable('it is not valid JSON');
  }
  if (!isRecord(data)) throw new UnreadableTable('it is not a list of models');
  return data;
}

/**
 * The name a table key is kept under: lower case, and without its
 * provider for `PLAIN_PROVIDERS` (`plain`, kept only where no entry has
 * that name). Undefined for keys that are skipped.
 */
function nameOf(key: string): { name: string; plain: boolean } | undefined {
  if (key.length > MAX_NAME || key === 'sample_spec') return undefined;
  const name = key.toLowerCase();
  const slash = name.indexOf('/');
  if (slash < 0) return { name, plain: false };
  if (!PLAIN_PROVIDERS.has(name.slice(0, slash))) return undefined;
  if (name.includes('/', slash + 1)) return undefined;
  return { name: name.slice(slash + 1), plain: true };
}
