// @vitest-environment happy-dom
import {
  NO_COST,
  NO_TOKENS,
  type HostEvent,
  type PriceTableStatus,
  type UsageRange,
  type UsageSummary,
} from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createUsageView,
  pricesLine,
  USAGE_RANGE_KEY,
  USAGE_TAB_KEY,
  type UsageView,
} from './usage-view.ts';

const PRICES: PriceTableStatus = {
  source: 'downloaded',
  updatedAt: '2026-12-11T09:12:00.000Z',
  models: 600,
  checkedAt: '2026-12-11T09:12:00.000Z',
  error: null,
  refreshing: false,
};

function summary(range: UsageRange, usd: number, turns = 3): UsageSummary {
  return {
    range,
    tokens: { ...NO_TOKENS, input: 1000 * usd },
    cost: { ...NO_COST, usd, pricedTokens: 1000 * usd },
    sessions: 2,
    turns,
    tools: [
      {
        tool: 'claude',
        tokens: { ...NO_TOKENS, input: 1000 * usd },
        cost: { ...NO_COST, usd, pricedTokens: 1000 * usd },
        sessions: 2,
      },
    ],
    buckets: [
      {
        start: '2026-12-11T12:00:00.000Z',
        end: '2026-12-12T12:00:00.000Z',
        tools: [{ tool: 'claude', tokens: 1000 * usd, usd }],
      },
    ],
  };
}

/** A host whose summaries wait until the test answers them. */
function fakeHost() {
  const asked: {
    range: UsageRange;
    answer(summary: UsageSummary): void;
    fail(error: Error): void;
  }[] = [];
  let listener: (event: HostEvent) => void = () => {};
  const calls: string[] = [];
  const api = {
    call: (method: string, params: { range: UsageRange }) => {
      calls.push(method);
      if (method === 'usage.prices') return Promise.resolve(PRICES);
      return new Promise((resolve, reject) =>
        asked.push({ range: params.range, answer: resolve, fail: reject }),
      );
    },
    onHostEvent: (on: (event: HostEvent) => void) => {
      listener = on;
      return () => (listener = () => {});
    },
  } as unknown as Parameters<typeof createUsageView>[0]['api'];
  const spent = () =>
    listener({
      type: 'event',
      event: 'usage.spent',
      data: { at: '2026-12-11T10:00:00.000Z' },
    });
  const prices = (updatedAt: string, refreshing = false) =>
    listener({
      type: 'event',
      event: 'usage.pricesChanged',
      data: { ...PRICES, updatedAt, refreshing },
    });
  const pricesAsked = () => calls.filter((m) => m === 'usage.prices').length;
  return { api, asked, spent, prices, pricesAsked };
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

function memoryStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  const kept = new Map<string, string>();
  return {
    getItem: (key) => kept.get(key) ?? null,
    setItem: (key, value) => void kept.set(key, value),
  };
}

let shown: UsageView | undefined;
afterEach(() => {
  shown?.hide();
  shown = undefined;
  document.body.replaceChildren();
  vi.useRealTimers();
});

function open(
  host: ReturnType<typeof fakeHost>,
  storage = memoryStorage(),
  now = () => new Date('2026-12-11T10:00:00Z'),
) {
  const root = document.createElement('section');
  document.body.append(root);
  const openPrices = vi.fn();
  const openRuns = vi.fn();
  const view = createUsageView({
    root,
    api: host.api,
    storage,
    openPrices,
    openRuns,
    now,
  });
  view.show();
  shown = view;
  const text = (selector: string) =>
    root.querySelector(selector)?.textContent ?? '';
  const press = (name: string) =>
    [...root.querySelectorAll('button')]
      .find((each) => each.textContent === name)
      ?.click();
  return { root, view, text, press, openPrices, openRuns, storage };
}

describe('the Usage view', () => {
  it('opens on the last 30 days at API prices, then shows the total and tools', async () => {
    const host = fakeHost();
    const { text } = open(host);
    expect(host.asked.map((each) => each.range)).toEqual(['30d']);
    expect(text('.usage-status span')).toBe('Loading usage…');
    host.asked[0]?.answer(summary('30d', 12.5));
    await settled();
    expect(text('.usage-headline')).toBe('$12.50');
    expect(text('.usage-subline')).toBe(
      'at API prices · 12.5K tokens · 2 sessions',
    );
    expect(text('.usage-tool-name')).toBe('Claude Code');
    expect(text('.usage-prices')).toMatch(/^Prices from LiteLLM, updated /);
    expect(text('.bar-chart caption')).toBe('Daily cost at API prices');
  });

  it('keeps the range and tab chosen across a restart', async () => {
    const host = fakeHost();
    const first = open(host);
    first.press('7 days');
    first.press('Tokens');
    expect(first.storage.getItem(USAGE_RANGE_KEY)).toBe('7d');
    expect(first.storage.getItem(USAGE_TAB_KEY)).toBe('tokens');
    first.view.hide();

    const again = fakeHost();
    const second = open(again, first.storage);
    expect(again.asked.map((each) => each.range)).toEqual(['7d']);
    again.asked[0]?.answer(summary('7d', 3));
    await settled();
    expect(second.text('.usage-headline')).toBe('3K');
    const pressed = [
      ...second.root.querySelectorAll('[aria-pressed="true"]'),
    ].map((each) => each.textContent);
    expect(pressed).toEqual(['7 days', 'Tokens']);
  });

  it('ignores an answer for a range left before it came', async () => {
    const host = fakeHost();
    const { press, text } = open(host);
    press('90 days');
    host.asked[1]?.answer(summary('90d', 90));
    host.asked[0]?.answer(summary('30d', 30));
    await settled();
    expect(text('.usage-headline')).toBe('$90.00');
  });

  it('says when nothing was spent, and leads to agent runs', async () => {
    const host = fakeHost();
    const { root, text, openRuns, press } = open(host);
    host.asked[0]?.answer({ ...summary('30d', 0, 0), tools: [] });
    await settled();
    expect(text('.empty-state-text')).toBe(
      'No AI work in the last 30 days. Agent runs and chats count here as they work.',
    );
    expect(root.querySelector<HTMLElement>('.usage-figures')?.hidden).toBe(
      true,
    );
    press('Open agent runs');
    expect(openRuns).toHaveBeenCalled();
  });

  it('says what went wrong and tries again', async () => {
    const host = fakeHost();
    const { text, press } = open(host);
    host.asked[0]?.fail(new Error('The host is busy.'));
    await settled();
    expect(text('.usage-status')).toContain(
      'Could not load usage: The host is busy.',
    );
    press('Try again');
    host.asked[1]?.answer(summary('30d', 1));
    await settled();
    expect(text('.usage-headline')).toBe('$1.00');
  });

  it('loads again as tokens are spent, at most every two seconds, keeping the switches', async () => {
    vi.useFakeTimers();
    const host = fakeHost();
    const { root, text } = open(host);
    host.asked[0]?.answer(summary('30d', 1));
    await vi.advanceTimersByTimeAsync(0);
    const switches = root.querySelector('.segmented');
    host.spent();
    host.spent();
    await vi.advanceTimersByTimeAsync(1000);
    expect(host.asked).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(host.asked).toHaveLength(2);
    // The figures stay while the new ones load.
    expect(root.querySelector<HTMLElement>('.usage-status')?.hidden).toBe(true);
    host.asked[1]?.answer(summary('30d', 2));
    await vi.advanceTimersByTimeAsync(0);
    expect(text('.usage-headline')).toBe('$2.00');
    expect(root.querySelector('.segmented')).toBe(switches);
  });

  it('loads what was spent while it was hidden at the next open', async () => {
    const host = fakeHost();
    const { view } = open(host);
    host.asked[0]?.answer(summary('30d', 1));
    await settled();
    view.hide();
    host.spent();
    expect(host.asked).toHaveLength(1);
    view.show();
    expect(host.asked).toHaveLength(2);
  });

  it('shows nothing but Loading before the first summary, and no figures after a failed one', async () => {
    const host = fakeHost();
    const { root } = open(host);
    const figures = root.querySelector<HTMLElement>('.usage-figures');
    expect(figures?.hidden).toBe(true);
    host.asked[0]?.fail(new Error('The host is busy.'));
    await settled();
    expect(figures?.hidden).toBe(true);
  });

  it('loads again when the host is back after a restart', async () => {
    vi.useFakeTimers();
    const host = fakeHost();
    const { view } = open(host);
    host.asked[0]?.answer(summary('30d', 1));
    await vi.advanceTimersByTimeAsync(0);
    view.setConnected(false);
    view.setConnected(true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(host.asked).toHaveLength(2);
  });

  it('prices everything again when the price table changes, not when an update only starts', async () => {
    vi.useFakeTimers();
    const host = fakeHost();
    open(host);
    host.asked[0]?.answer(summary('30d', 1));
    await vi.advanceTimersByTimeAsync(0);
    host.prices('2026-12-11T09:12:00.000Z');
    host.prices('2026-12-11T09:12:00.000Z', true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(host.asked).toHaveLength(1);
    const linesBefore = host.pricesAsked();
    host.prices('2026-12-11T10:00:00.000Z');
    await vi.advanceTimersByTimeAsync(2000);
    expect(host.asked).toHaveLength(2);
    expect(host.pricesAsked()).toBe(linesBefore + 1);
  });

  it('loads again once a new day begins', async () => {
    vi.useFakeTimers();
    const host = fakeHost();
    let clock = new Date('2026-12-12T11:00:00Z');
    open(host, memoryStorage(), () => clock);
    host.asked[0]?.answer(summary('30d', 1));
    await vi.advanceTimersByTimeAsync(0);
    clock = new Date('2026-12-12T11:59:00Z');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(host.asked).toHaveLength(1);
    // The last bar ended at 12:00.
    clock = new Date('2026-12-12T12:00:00Z');
    await vi.advanceTimersByTimeAsync(60_001);
    expect(host.asked).toHaveLength(2);
  });

  it('opens Settings › Usage from the price line', async () => {
    const host = fakeHost();
    const { root, openPrices } = open(host);
    await settled();
    root.querySelector<HTMLButtonElement>('.usage-prices')?.click();
    expect(openPrices).toHaveBeenCalled();
  });
});

describe('pricesLine', () => {
  it('says whether the prices came with the app or were updated', () => {
    const now = new Date('2026-12-11T10:00:00Z');
    expect(pricesLine(PRICES, now)).toMatch(/^Prices from LiteLLM, updated /);
    expect(pricesLine({ ...PRICES, source: 'bundled' }, now)).toMatch(
      /^Prices from LiteLLM, as of /,
    );
  });
});
