import { z } from 'zod';
import { NoParams } from './no-params.ts';

/*
 * Claude Code and Codex use from outside Ariadne: what the tools' own logs
 * on this computer say was spent in a terminal or another app, counted
 * beside Ariadne's own runs and answers unless the user turns it off.
 */

/** Where the work was done: in Ariadne, or outside it on this computer. */
export const UsageSource = z.enum(['ariadne', 'outside']);
export type UsageSource = z.infer<typeof UsageSource>;

/** How reading the tools' logs goes, for Settings › Usage. */
export const OutsideUsageStatus = z.object({
  /** Whether use outside Ariadne is read and counted. */
  on: z.boolean(),
  /** Log files read so far. */
  files: z.int().nonnegative(),
  /** Lines that could not be read (broken, or too long), all told. */
  skipped: z.int().nonnegative(),
  /** When the logs were last read through; null before the first time. */
  readAt: z.iso.datetime().nullable(),
  /** Why the last read failed, in words for the user; null when it didn't. */
  problem: z.string().max(500).nullable(),
});
export type OutsideUsageStatus = z.infer<typeof OutsideUsageStatus>;

export const OutsideUsageMethods = {
  /** Whether use outside Ariadne is counted, and how reading it goes. */
  'usage.outside': { params: NoParams, result: OutsideUsageStatus },
  /**
   * Turns counting use outside Ariadne on or off. Off stops reading the
   * logs and leaves what was read out of every total; on again catches up
   * from where the reading stopped.
   */
  'usage.setOutside': {
    params: z.object({ on: z.boolean() }),
    result: OutsideUsageStatus,
  },
} as const;

export const OutsideUsageEvents = [
  /** Counting use outside Ariadne was turned on or off, or read more. */
  z.object({
    type: z.literal('event'),
    event: z.literal('usage.outsideChanged'),
    data: OutsideUsageStatus,
  }),
] as const;
