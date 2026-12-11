import { z } from 'zod';
import { ConversationId } from './conversations.ts';
import { NoParams } from './no-params.ts';
import { RUN_HARNESSES, RunId } from './runs.ts';
import { NO_COST, PriceTableStatus, UsageCost } from './usage-prices.ts';

/**
 * Usage: the tokens each agent run and assistant answer spent, by tool and
 * model, one entry per model turn. Runs on a subscription bill nothing per
 * run, so this is what shows how big the work was.
 */

/** The tools that spend tokens: the run harnesses and a local model server. */
export const UsageTool = z.enum([
  'claude',
  'codex',
  'gemini',
  'antigravity',
  'copilot',
  'local',
]);
export type UsageTool = z.infer<typeof UsageTool>;

/** A tool as the app names it: Claude Code, Codex, Local model. */
export function usageToolName(tool: UsageTool): string {
  return tool === 'local' ? 'Local model' : RUN_HARNESSES[tool].name;
}

const Count = z.number().int().nonnegative();

/**
 * Tokens by type. `input` leaves out what was read from or written to the
 * prompt cache, which `cacheRead` and `cacheWrite` count. `reasoning` is
 * the part of `output` the model spent thinking, already counted there.
 */
export const UsageTokens = z.object({
  input: Count,
  cacheRead: Count,
  cacheWrite: Count,
  output: Count,
  reasoning: Count,
});
export type UsageTokens = z.infer<typeof UsageTokens>;

export const NO_TOKENS: UsageTokens = {
  input: 0,
  cacheRead: 0,
  cacheWrite: 0,
  output: 0,
  reasoning: 0,
};

/** Every token processed: input, cache and output (reasoning is in output). */
export function totalTokens(tokens: UsageTokens): number {
  return tokens.input + tokens.cacheRead + tokens.cacheWrite + tokens.output;
}

/** What usage is asked about: one run, or one conversation with the assistant. */
export const UsageSubject = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('run'), id: RunId }),
  z.object({ kind: z.literal('conversation'), id: ConversationId }),
]);
export type UsageSubject = z.infer<typeof UsageSubject>;

/** What a run or a conversation has spent so far. */
export const UsageTotals = z.object({
  tokens: UsageTokens,
  /**
   * What the tools said it cost at API prices, where they say (Claude
   * Code does); null when none did.
   */
  costUsd: z.number().nonnegative().nullable(),
  /** What it would have cost at API prices, from the host's price table. */
  cost: UsageCost,
  /** Model turns recorded; 0 until the first one ends. */
  turns: Count,
  /** Turns whose tool did not say how many tokens they took. */
  unreported: Count,
});
export type UsageTotals = z.infer<typeof UsageTotals>;

export const NO_USAGE: UsageTotals = {
  tokens: NO_TOKENS,
  costUsd: null,
  cost: NO_COST,
  turns: 0,
  unreported: 0,
};

export const UsageMethods = {
  /** What a run or a conversation has spent so far. */
  'usage.totals': { params: UsageSubject, result: UsageTotals },
  /** Where the prices in use came from, and how the last update went. */
  'usage.prices': { params: NoParams, result: PriceTableStatus },
  /** Gets the newest price table now, and says how it went. */
  'usage.refreshPrices': { params: NoParams, result: PriceTableStatus },
} as const;

export const UsageEvents = [
  /**
   * A run or a conversation spent more: its totals now. Sent to every
   * client while it works, as each model turn ends.
   */
  z.object({
    type: z.literal('event'),
    event: z.literal('usage.changed'),
    data: z.object({ subject: UsageSubject, totals: UsageTotals }),
  }),
  /**
   * The price table changed, or an update of it started or ended: every
   * cost shown may be out of date.
   */
  z.object({
    type: z.literal('event'),
    event: z.literal('usage.pricesChanged'),
    data: PriceTableStatus,
  }),
] as const;
