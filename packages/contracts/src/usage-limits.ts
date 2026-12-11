import { z } from 'zod';
import { ConnectionId } from './connection-ids.ts';
import { RunId } from './runs.ts';
import { UsageRange } from './usage-summary.ts';
import { UsageTool } from './usage.ts';

/*
 * Subscription limits: how much of each plan's usage windows (Claude's
 * five hours and week, Codex's) the user's accounts have used, as the
 * tools themselves report it, and when limits were reached. Ariadne reads
 * no credentials for this, only what Claude Code and Codex tell it.
 */

/** The tools that report their plan's limits. */
export const LimitTool = z.enum(['claude', 'codex']);
export type LimitTool = z.infer<typeof LimitTool>;

/**
 * Where a window stands: fine, close to its limit (as the tool warns), or
 * reached, when the tool refuses work until it resets.
 */
export const LimitStatus = z.enum(['allowed', 'warning', 'reached']);
export type LimitStatus = z.infer<typeof LimitStatus>;

/** Most windows one account shows; tools report two to five. */
export const MAX_LIMIT_WINDOWS = 16;

/** One usage window of an account's plan, as last reported. */
export const LimitWindow = z.object({
  /** The tool's own id for it, such as `five_hour` or `codex:primary`. */
  id: z.string().min(1).max(80),
  /** In words: Five hours, Week, Week, Opus. */
  name: z.string().min(1).max(120),
  /** How much of it is used, 0 to 100; null when the tool did not say. */
  usedPercent: z.number().min(0).max(100).nullable(),
  /** When it starts over; null when the tool did not say. */
  resetsAt: z.iso.datetime().nullable(),
  status: LimitStatus,
  /** When the tool last reported it. */
  asOf: z.iso.datetime(),
});
export type LimitWindow = z.infer<typeof LimitWindow>;

/** One signed-in Claude or Codex account and its windows. */
export const AccountLimits = z.object({
  tool: LimitTool,
  /** The connection it signs in with. */
  account: ConnectionId,
  /** As the user named the connection in Settings › AI. */
  accountName: z.string().max(200),
  /** The plan, such as Pro plan, when the tool says. */
  plan: z.string().max(80).nullable(),
  /** Shortest window first; empty until the tool first reports them. */
  windows: z.array(LimitWindow).max(MAX_LIMIT_WINDOWS),
  /** Why its limits could not be read just now, in words for the user. */
  problem: z.string().max(500).nullable(),
});
export type AccountLimits = z.infer<typeof AccountLimits>;

/** A time a window's limit was reached. */
export const LimitHit = z.object({
  tool: LimitTool,
  account: ConnectionId,
  accountName: z.string().max(200),
  /** The window, in words. */
  window: z.string().max(120),
  /** When Ariadne first heard it was reached. */
  reachedAt: z.iso.datetime(),
  /** When the window starts over; null when the tool did not say. */
  resetsAt: z.iso.datetime().nullable(),
  /** Agent runs it stopped. */
  runs: z.int().nonnegative(),
});
export type LimitHit = z.infer<typeof LimitHit>;

/** What a tool that reports no limits spent lately, in tokens. */
export const UnreportedUse = z.object({
  tool: UsageTool,
  /** Over the last five hours. */
  fiveHours: z.int().nonnegative(),
  /** Over the last seven days. */
  week: z.int().nonnegative(),
});
export type UnreportedUse = z.infer<typeof UnreportedUse>;

/** Most accounts and limit hits the Limits tab shows. */
export const MAX_LIMIT_ACCOUNTS = 50;
export const MAX_LIMIT_HITS = 200;

export const UsageLimits = z.object({
  range: UsageRange,
  /** Accounts that reported limits or spent tokens in the last week. */
  accounts: z.array(AccountLimits).max(MAX_LIMIT_ACCOUNTS),
  /** Tools without limits to report that spent tokens in the last week. */
  unreported: z.array(UnreportedUse).max(UsageTool.options.length),
  /** Limits reached over the range, newest first. */
  hits: z.array(LimitHit).max(MAX_LIMIT_HITS),
});
export type UsageLimits = z.infer<typeof UsageLimits>;

/** The limit that stopped a run, for its header. */
export const RunLimit = z.object({
  tool: LimitTool,
  /** The window, in words. */
  window: z.string().max(120),
  resetsAt: z.iso.datetime().nullable(),
});
export type RunLimit = z.infer<typeof RunLimit>;

export const UsageLimitsMethods = {
  /**
   * Each account's windows as last reported, the tools that report none,
   * and the limits reached over `range`. Asks Codex for its accounts'
   * windows anew; `usage.limitsChanged` says when they come.
   */
  'usage.limits': {
    params: z.object({ range: UsageRange }),
    result: UsageLimits,
  },
  /** The limit that stopped a run, if one did. */
  'usage.runLimit': {
    params: z.object({ id: RunId }),
    result: RunLimit.nullable(),
  },
} as const;

export const UsageLimitsEvents = [
  /** An account's windows were reported, or a limit was reached. */
  z.object({
    type: z.literal('event'),
    event: z.literal('usage.limitsChanged'),
    data: z.object({ at: z.iso.datetime() }),
  }),
] as const;
