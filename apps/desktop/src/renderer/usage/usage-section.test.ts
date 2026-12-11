// @vitest-environment happy-dom
import type { HostEvent, PriceTableStatus } from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SettingsContext } from '../settings/settings-section.ts';
import {
  priceProblemText,
  priceTableText,
  usageSection,
} from './usage-section.ts';

const now = new Date('2026-12-11T15:00:00');
const status = (extra: Partial<PriceTableStatus> = {}): PriceTableStatus => ({
  source: 'downloaded',
  updatedAt: new Date('2026-12-11T09:30:00').toISOString(),
  models: 1595,
  checkedAt: new Date('2026-12-11T09:30:00').toISOString(),
  error: null,
  refreshing: false,
  ...extra,
});

describe('the price list in words', () => {
  it('says where the prices came from and when', () => {
    expect(priceTableText(status(), now)).toMatch(
      /^Prices from LiteLLM’s price list, updated Today .+ \(1,595 models\)\.$/,
    );
    expect(priceTableText(status({ source: 'bundled' }), now)).toMatch(
      /^Prices that came with Ariadne, from LiteLLM’s price list of Today .+\.$/,
    );
  });

  it('says why newer prices could not be had, and only then', () => {
    expect(priceProblemText(status(), now)).toBe('');
    expect(
      priceProblemText(
        status({ error: 'Could not reach the price list’s site.' }),
        now,
      ),
    ).toMatch(
      /^Could not get newer prices \(Today .+\): Could not reach the price list’s site\. Ariadne keeps the prices above and tries again within the hour\.$/,
    );
  });
});

describe('Settings › Usage', () => {
  afterEach(() => document.body.replaceChildren());

  function mount(call: (method: string) => Promise<unknown>) {
    const root = document.createElement('div');
    document.body.append(root);
    const errors: unknown[] = [];
    let listener: (event: HostEvent) => void = () => {};
    const context = {
      api: {
        call,
        onHostEvent: (on: (event: HostEvent) => void) => {
          listener = on;
          return () => {};
        },
      },
      onError: (error: unknown) => errors.push(error),
      connected: () => true,
    } as unknown as SettingsContext;
    const part = usageSection.mount(root, context) ?? {};
    const push = (data: PriceTableStatus) =>
      listener({ type: 'event', event: 'usage.pricesChanged', data });
    return { root, part, errors, push };
  }

  const flush = () => new Promise((resolve) => setTimeout(resolve));

  it('shows the price list and refreshes it, busy until done', async () => {
    let settle: (value: PriceTableStatus) => void = () => {};
    const call = vi.fn((method: string) =>
      method === 'usage.prices'
        ? Promise.resolve(status({ source: 'bundled' }))
        : new Promise((resolve) => (settle = resolve)),
    );
    const { root, part } = mount(call);
    part.show?.();
    await flush();
    const summary = root.querySelector('#usage-prices')!;
    expect(summary.textContent).toMatch(/^Prices that came with Ariadne/);
    const refresh = root.querySelector<HTMLButtonElement>(
      '#usage-refresh-prices',
    )!;
    refresh.focus();
    refresh.click();
    expect(call).toHaveBeenLastCalledWith('usage.refreshPrices', undefined);
    // Busy, and still where the keyboard is; a second press asks nothing more.
    expect(refresh.getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(refresh);
    expect(refresh.textContent).toBe('Refreshing prices…');
    refresh.click();
    expect(
      call.mock.calls.filter(([method]) => method === 'usage.refreshPrices'),
    ).toHaveLength(1);
    settle(status());
    await flush();
    expect(refresh.getAttribute('aria-disabled')).toBe('false');
    expect(refresh.textContent).toBe('Refresh prices');
    expect(summary.textContent).toMatch(/^Prices from LiteLLM’s price list/);
    expect(root.querySelector('[role="status"]')!.textContent).toBe(
      'Prices updated.',
    );
  });

  it('says a failed update keeps the last prices, and follows the host', async () => {
    const { root, part, push } = mount(() =>
      Promise.resolve(
        status({
          error: 'The price list’s site answered with an error (503).',
        }),
      ),
    );
    part.show?.();
    await flush();
    const problem = root.querySelector<HTMLElement>('.usage-price-problem')!;
    expect(problem.hidden).toBe(false);
    expect(problem.textContent).toMatch(/\(503\)\. Ariadne keeps the prices/);
    push(status());
    expect(problem.hidden).toBe(true);
    push(status({ refreshing: true }));
    expect(
      root
        .querySelector<HTMLButtonElement>('#usage-refresh-prices')!
        .getAttribute('aria-disabled'),
    ).toBe('true');
  });
});
