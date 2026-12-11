import { z } from 'zod';
import { ConnectionId } from './connection-ids.ts';
import { NoParams } from './no-params.ts';
import { UsageCost } from './usage-prices.ts';

/*
 * What the subscriptions cost: each AI account's plan price per month, as
 * the user typed it in Settings › Usage, and the Usage view's comparison of
 * this month's use at API prices with the plans' total.
 */

/** Highest monthly price a plan can have, in dollars. */
export const MAX_PLAN_USD = 10_000;

/** A plan's price per month in dollars, to the cent. */
export const PlanPrice = z
  .number()
  .positive()
  .max(MAX_PLAN_USD)
  .transform((usd) => Math.round(usd * 100) / 100);
export type PlanPrice = z.infer<typeof PlanPrice>;

/** Each account's plan price per month; an account left out has none. */
export const PlanPrices = z.partialRecord(ConnectionId, PlanPrice);
export type PlanPrices = z.infer<typeof PlanPrices>;

/**
 * This month's use next to what the plans it ran on cost: for the accounts
 * the Usage view's filters pick that have a price.
 */
export const UsagePlans = z.object({
  /** The plans' prices per month, added up. */
  usd: z.number().nonnegative(),
  /** How many accounts have a price among those counted. */
  accounts: z.int().positive(),
  /** Where this month began, in this computer's time. */
  monthStart: z.iso.datetime(),
  /** What the use picked this month would have cost at API prices. */
  cost: UsageCost,
});
export type UsagePlans = z.infer<typeof UsagePlans>;

/**
 * How many times the plans' price the month's use is worth, to one
 * decimal; null when nothing is priced yet or the plans cost nothing.
 */
export function planRatio(plans: UsagePlans): number | null {
  if (plans.usd <= 0 || plans.cost.usd <= 0) return null;
  return Math.round((plans.cost.usd / plans.usd) * 10) / 10;
}

export const UsagePlanMethods = {
  /** Every account's plan price per month. */
  'usage.plans': { params: NoParams, result: PlanPrices },
  /**
   * Sets an account's plan price per month, or takes it away (null);
   * answers every price. A model on this computer has no plan.
   */
  'usage.setPlan': {
    params: z.object({ account: ConnectionId, usd: PlanPrice.nullable() }),
    result: PlanPrices,
  },
} as const;

export const UsagePlanEvents = [
  /** A plan price was set or taken away; carries them all. */
  z.object({
    type: z.literal('event'),
    event: z.literal('usage.plansChanged'),
    data: PlanPrices,
  }),
] as const;
