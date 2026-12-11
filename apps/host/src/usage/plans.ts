import {
  connectionHarness,
  PlanPrices,
  priceTotals,
  RunHarness,
  type ConnectionId,
  type PriceList,
  type UsageFilter,
  type UsagePlans,
} from '@ariadne/contracts';
import { eq } from 'drizzle-orm';
import type { WorkspaceDb } from '../db/index.ts';
import { workspaceMeta } from '../db/schema.ts';
import { RpcError } from '../rpc.ts';
import { addUp, modelUsage, sliceWhere, SUM_COLUMNS } from './slices.ts';
import type { SliceSums } from './slices.ts';

/*
 * What the subscriptions cost: each account's plan price per month, kept
 * in the workspace, and this month's use beside the prices of the plans
 * it ran on.
 */

/** Where the plan prices are kept, as JSON. */
const PLANS_KEY = 'usage.plans';

/**
 * Each account's plan price per month (Settings › Usage), for the accounts
 * that exist: a removed connection's price stays stored, in case it comes
 * back, but counts nowhere.
 */
export class PlanStore {
  readonly #db: WorkspaceDb;
  /** The accounts that exist now: the tools' own and the ones added. */
  readonly #accounts: () => readonly ConnectionId[];
  readonly #listeners = new Set<(prices: PlanPrices) => void>();

  constructor(db: WorkspaceDb, accounts: () => readonly ConnectionId[]) {
    this.#db = db;
    this.#accounts = accounts;
  }

  /** Every price of an account that exists. */
  prices(): PlanPrices {
    const known = new Set<string>(this.#accounts());
    const prices: PlanPrices = {};
    // One by one, so one this build can't read leaves the others.
    for (const [key, usd] of Object.entries(this.#stored())) {
      if (!known.has(key)) continue;
      const one = PlanPrices.safeParse({ [key]: usd });
      if (one.success) Object.assign(prices, one.data);
    }
    return prices;
  }

  /** Sets `account`'s price, or takes it away (null); answers them all. */
  set(account: ConnectionId, usd: number | null): PlanPrices {
    if (connectionHarness(account) === 'local')
      throw new RpcError(
        'bad_request',
        'A model on this computer has no plan to price.',
      );
    if (!this.#accounts().includes(account))
      throw new RpcError('bad_request', 'That account is gone.');
    const stored = this.#stored();
    if (usd === null) delete stored[account];
    else stored[account] = usd;
    const value = JSON.stringify(stored);
    this.#db
      .insert(workspaceMeta)
      .values({ key: PLANS_KEY, value })
      .onConflictDoUpdate({ target: workspaceMeta.key, set: { value } })
      .run();
    const prices = this.prices();
    for (const listener of this.#listeners) listener(prices);
    return prices;
  }

  /** Hears every change of a price; returns how to stop. */
  onChange(listener: (prices: PlanPrices) => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /** The prices as written; an unreadable copy counts as none. */
  #stored(): Record<string, unknown> {
    const raw = this.#db
      .select({ value: workspaceMeta.value })
      .from(workspaceMeta)
      .where(eq(workspaceMeta.key, PLANS_KEY))
      .get()?.value;
    if (raw === undefined) return {};
    try {
      const parsed: unknown = JSON.parse(raw);
      return typeof parsed === 'object' &&
        parsed !== null &&
        !Array.isArray(parsed)
        ? { ...(parsed as Record<string, unknown>) }
        : {};
    } catch {
      // Written by hand or by a broken build: no prices still works.
      return {};
    }
  }
}

/** The accounts a price can be set for: every tool's own, and the added. */
export function pricedAccounts(
  added: readonly { id: ConnectionId }[],
): ConnectionId[] {
  return [...RunHarness.options, ...added.map((connection) => connection.id)];
}

/**
 * The priced accounts `filter` picks, and their prices added up: one
 * account's, a tool's accounts', or every one. None with a project picked,
 * as a plan isn't per project, nor for work by an account nobody recorded.
 */
export function plansInScope(
  prices: PlanPrices,
  filter: UsageFilter,
): { usd: number; accounts: ConnectionId[] } | null {
  if (filter.project !== undefined || filter.account === null) return null;
  let usd = 0;
  const accounts: ConnectionId[] = [];
  for (const [id, price] of Object.entries(prices) as [
    ConnectionId,
    number,
  ][]) {
    if (filter.account !== undefined && id !== filter.account) continue;
    if (filter.tool !== undefined && connectionHarness(id) !== filter.tool)
      continue;
    usd += price;
    accounts.push(id);
  }
  return accounts.length === 0
    ? null
    : { usd: Math.round(usd * 100) / 100, accounts };
}

export interface MonthPlansOptions {
  db: WorkspaceDb;
  prices: PriceList;
  plans: PlanPrices;
  filter: UsageFilter;
  outside: boolean;
  now: Date;
}

/**
 * This calendar month's use that `filter` picks by the accounts with a
 * price, at API prices, beside those prices; null when none has one. Use
 * by an account without a price counts in neither.
 */
export function monthPlans({
  db,
  prices,
  plans,
  filter,
  outside,
  now,
}: MonthPlansOptions): UsagePlans | null {
  const scope = plansInScope(plans, filter);
  if (!scope) return null;
  const start = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 1).toISOString();
  const where = sliceWhere(start, end, filter, outside);
  const priced = scope.accounts.map(() => '?').join(', ');
  const slices = db.$client
    .prepare(
      `SELECT slice.tool AS tool, slice.model AS model, ${SUM_COLUMNS}
       FROM usage_slices AS slice
       WHERE ${where.sql} AND slice.account IN (${priced})
       GROUP BY slice.tool, slice.model`,
    )
    .all(...where.values, ...scope.accounts) as SliceSums[];
  return {
    usd: scope.usd,
    accounts: scope.accounts.length,
    monthStart: start,
    cost: priceTotals(prices, addUp(slices).map(modelUsage)),
  };
}
