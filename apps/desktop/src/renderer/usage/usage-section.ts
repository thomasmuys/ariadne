import type { PriceTableStatus } from '@ariadne/contracts';
import { button, el } from '../dom.ts';
import { errorText } from '../error-text.ts';
import { versionTime } from '../history.ts';
import { latestAnswer } from '../latest-answer.ts';
import type { SettingsSection } from '../settings/settings-section.ts';
import { mountOutsideSetting } from './outside-setting.ts';
import { mountPlanPrices } from './plan-prices-setting.ts';

/** Where the price table in use came from, and how current it is. */
export function priceTableText(
  status: PriceTableStatus,
  now = new Date(),
): string {
  const when = versionTime(status.updatedAt, now);
  const models = `${status.models.toLocaleString('en')} models`;
  return status.source === 'downloaded'
    ? `Prices from LiteLLM’s price list, updated ${when} (${models}).`
    : `Prices that came with Ariadne, from LiteLLM’s price list of ${when} (${models}).`;
}

/** Why the last try to get newer prices failed, or '' when it didn't. */
export function priceProblemText(
  status: PriceTableStatus,
  now = new Date(),
): string {
  if (status.error === null || status.checkedAt === null) return '';
  return `Could not get newer prices (${versionTime(status.checkedAt, now)}): ${status.error} Ariadne keeps the prices above and tries again within the hour.`;
}

/**
 * Settings › Usage: the price list AI use is costed at, how current it
 * is, and Refresh prices (the host gets a new list once a day by itself);
 * what each account's plan costs per month; and whether the AI tools’ use
 * outside Ariadne counts.
 */
export const usageSection: SettingsSection = {
  id: 'usage',
  label: 'Usage',
  group: 'AI',
  description:
    'Runs and chats show what their tokens would have cost at API prices. Your subscriptions bill nothing per token: this shows what the work is worth.',
  keywords: [
    'cost',
    'price',
    'tokens',
    'api',
    'dollars',
    'litellm',
    'terminal',
    'outside',
    'plan',
    'subscription',
  ],
  settings: [
    {
      label: 'Price list',
      help: 'Where the API prices come from and when they were updated.',
      keywords: ['cost', 'litellm', 'pricing', 'unpriced'],
      anchor: 'usage-prices',
    },
    {
      label: 'Refresh prices',
      help: 'Gets the newest API prices now.',
      keywords: ['update', 'download', 'cost'],
      anchor: 'usage-refresh-prices',
    },
    {
      label: 'Plan prices',
      help: 'What each AI account’s plan costs per month, to compare with its use at API prices.',
      keywords: [
        'subscription',
        'plan',
        'monthly',
        'price',
        'pro',
        'max',
        'plus',
        'worth',
      ],
      anchor: 'usage-plans',
    },
    {
      label: 'Count AI tools’ use outside Ariadne',
      help: 'Counts work done in a terminal or another app on this computer, read from the tools’ own logs.',
      keywords: [
        'terminal',
        'cli',
        'logs',
        'import',
        'outside',
        'codex',
        'gemini',
        'antigravity',
        'copilot',
      ],
      anchor: 'usage-outside',
    },
  ],
  mount(root, { api, onError, connected }) {
    const summary = el('p', {
      className: 'settings-status',
      id: 'usage-prices',
    });
    const problem = el('p', { className: 'usage-price-problem' });
    problem.hidden = true;
    // Says how a refresh the user asked for went.
    const announcer = el('p', { className: 'visually-hidden' });
    announcer.setAttribute('role', 'status');
    const refresh = button('Refresh prices', refreshNow, {
      id: 'usage-refresh-prices',
    });
    root.append(
      summary,
      problem,
      el('div', { className: 'settings-actions' }, refresh),
      announcer,
    );
    const plans = mountPlanPrices(root, { api, onError, connected });
    const outside = mountOutsideSetting(root, { api, onError, connected });
    const parts = [plans, outside];
    let shown = false;
    /** True while a refresh the user asked for is on its way. */
    let refreshing = false;
    const loads = latestAnswer(() => shown);

    function draw(status: PriceTableStatus): void {
      summary.textContent = priceTableText(status);
      problem.textContent = priceProblemText(status);
      problem.hidden = problem.textContent === '';
      setBusy(refreshing || status.refreshing);
    }

    function setBusy(busy: boolean): void {
      // Never `disabled`: that would drop the keyboard to the page.
      refresh.setAttribute('aria-disabled', String(busy || !connected()));
      // A busy button says so in its name.
      refresh.textContent = busy ? 'Refreshing prices…' : 'Refresh prices';
    }

    function load(): void {
      if (!shown || !connected()) return;
      const mine = loads.ask();
      api.call('usage.prices', undefined).then(
        (status) => {
          if (!mine.stale()) draw(status);
        },
        (error: unknown) => {
          if (!mine.stale()) onError(error);
        },
      );
    }

    function refreshNow(): void {
      if (refresh.getAttribute('aria-disabled') === 'true') return;
      refreshing = true;
      announcer.textContent = '';
      setBusy(true);
      api.call('usage.refreshPrices', undefined).then(
        (status) => {
          refreshing = false;
          // Newer than any status still on its way.
          loads.drop();
          if (shown) draw(status);
          announcer.textContent =
            status.error === null
              ? 'Prices updated.'
              : priceProblemText(status);
        },
        (error: unknown) => {
          refreshing = false;
          setBusy(false);
          onError(new Error(`Could not refresh prices: ${errorText(error)}`));
          load();
        },
      );
    }

    api.onHostEvent((event) => {
      if (event.event !== 'usage.pricesChanged') return;
      // Newer than any answer on its way.
      loads.drop();
      if (shown) draw(event.data);
    });

    return {
      show() {
        shown = true;
        load();
        for (const part of parts) part.show?.();
      },
      hide() {
        shown = false;
        loads.drop();
        for (const part of parts) part.hide?.();
      },
      setConnected(isConnected) {
        if (isConnected) load();
        setBusy(refreshing);
        for (const part of parts) part.setConnected?.(isConnected);
      },
    };
  },
};
