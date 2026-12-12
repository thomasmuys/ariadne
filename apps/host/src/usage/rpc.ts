import { connectionName, type ConnectionId } from '@ariadne/contracts';
import { ConnectionNameStore } from '../ai/connections.ts';
import type { HostContext, HostFeature } from '../host-feature.ts';
import { codexAccess, type CodexAccess } from '../codex/codex.ts';
import { WebFetcher } from '../web-fetch.ts';
import { CodexLimitReader } from './codex-limits.ts';
import { OutsideImport } from './outside/importer.ts';
import { PlanStore, pricedAccounts } from './plans.ts';
import type { UsageReader } from './mcp.ts';
import type { LogRoot } from './outside/protocol.ts';
import { logRoots } from './outside/roots.ts';
import { PriceUpdater } from './price-updater.ts';

/** How soon after start the host looks whether the price table is due. */
const FIRST_CHECK_MS = 60_000;
/** How often it looks again; it downloads at most once a day. */
const CHECK_EVERY_MS = 60 * 60_000;
const USER_AGENT = 'Ariadne/1.0 (price table)';
/** How soon after start the tools' logs are first read. */
const FIRST_READ_MS = 15_000;
/** How often they are read again: use shows within a minute. */
const READ_EVERY_MS = 30_000;

export interface UsageFeatureOptions {
  /** The fetcher for the price table; tests reach a server of their own. */
  web?: Pick<WebFetcher, 'get'>;
  /** The sign-in folders whose logs are read; tests use folders of their own. */
  logRoots?: () => LogRoot[];
  /** The Codex whose accounts' limits are read; tests pass a stand-in. */
  codex?: Pick<CodexAccess, 'path' | 'spawn' | 'env'>;
}

/** Each account's plan price, told to every client as one changes. */
function planPrices({
  db,
  workspace,
  clients,
}: Pick<HostContext, 'db' | 'workspace' | 'clients'>) {
  const plans = new PlanStore(db, () =>
    pricedAccounts(workspace.connections.list()),
  );
  const stop = plans.onChange((prices) =>
    clients.broadcast({
      type: 'event',
      event: 'usage.plansChanged',
      data: prices,
    }),
  );
  return { plans, stop };
}

/**
 * Usage over RPC: a run's or a conversation's totals, and their new
 * totals to every client as each model turn ends; what everything spent
 * over a range, for the Usage view, and word that more was spent; the
 * price table they are costed at, kept current; and the AI tools' use
 * from outside Ariadne, read from their logs every half minute unless
 * turned off; and what each account's plan costs per month. Agents and
 * the assistant read the same summary and limits (`agentTools`).
 */
export function usageFeature(
  { db, workspace, clients }: Pick<HostContext, 'db' | 'workspace' | 'clients'>,
  {
    web = new WebFetcher({ userAgent: USER_AGENT }),
    logRoots: roots = () => logRoots(workspace.connections.list()),
    codex = codexAccess(),
  }: UsageFeatureOptions = {},
): HostFeature<
  | 'usage.totals'
  | 'usage.summary'
  | 'usage.prices'
  | 'usage.refreshPrices'
  | 'usage.outside'
  | 'usage.setOutside'
  | 'usage.limits'
  | 'usage.runLimit'
  | 'usage.plans'
  | 'usage.setPlan'
> & { agentTools: { usage: UsageReader } } {
  const { usage } = workspace;
  const outside = new OutsideImport({
    db,
    usage,
    roots,
    onStatus: (status) =>
      clients.broadcast({
        type: 'event',
        event: 'usage.outsideChanged',
        data: status,
      }),
  });
  const stopReads = outside.every({
    firstMs: FIRST_READ_MS,
    everyMs: READ_EVERY_MS,
  });
  const connectionNames = new ConnectionNameStore(db);
  // Accounts as the user named their connections in Settings › AI.
  const accountName = () => {
    const setup = {
      names: connectionNames.names(),
      added: workspace.connections.list(),
    };
    return (id: ConnectionId) => connectionName(setup, id);
  };
  const codexLimits = new CodexLimitReader({
    codex,
    connections: workspace.connections,
    limits: usage.limits,
  });
  const stopLimits = usage.limits.onChange((at) =>
    clients.broadcast({
      type: 'event',
      event: 'usage.limitsChanged',
      data: { at },
    }),
  );
  const { plans, stop: stopPlans } = planPrices({ db, workspace, clients });
  const updater = new PriceUpdater({ table: usage.prices, web });
  const stopTotals = usage.onChange((subject, totals) =>
    clients.broadcast({
      type: 'event',
      event: 'usage.changed',
      data: { subject, totals },
    }),
  );
  const stopSpent = usage.onSpent((at) =>
    clients.broadcast({ type: 'event', event: 'usage.spent', data: { at } }),
  );
  const stopPrices = usage.prices.onChange((status) =>
    clients.broadcast({
      type: 'event',
      event: 'usage.pricesChanged',
      data: status,
    }),
  );
  const stopChecks = updater.every({
    firstMs: FIRST_CHECK_MS,
    everyMs: CHECK_EVERY_MS,
  });
  // The view's numbers, for it and for agents and the assistant alike.
  const reader: UsageReader = {
    summary: (params) =>
      usage.summary(
        { ...params, outside: outside.on, plans: plans.prices() },
        accountName(),
      ),
    limits: (range) => {
      // Codex reports its windows only while it works: ask it now.
      void codexLimits.refresh();
      return usage.limits.limits({
        range,
        names: accountName(),
        outside: outside.on,
      });
    },
  };
  return {
    handlers: {
      'usage.totals': (subject) => usage.totals(subject),
      'usage.summary': (params) => reader.summary(params),
      'usage.prices': () => usage.prices.status(),
      'usage.refreshPrices': () => updater.refresh(),
      'usage.outside': () => outside.status(),
      'usage.setOutside': ({ on }) => outside.setOn(on),
      'usage.limits': ({ range }) => reader.limits(range),
      'usage.runLimit': ({ id }) => usage.limits.runLimit(id),
      'usage.plans': () => plans.prices(),
      'usage.setPlan': ({ account, usd }) => plans.set(account, usd),
    },
    close: async () => {
      stopReads();
      await outside.close();
      stopChecks();
      stopTotals();
      stopSpent();
      stopPrices();
      stopLimits();
      stopPlans();
      await Promise.all([updater.close(), codexLimits.close()]);
    },
    agentTools: { usage: reader },
  };
}
