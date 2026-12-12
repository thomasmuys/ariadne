// @vitest-environment happy-dom
import {
  NO_COST,
  NO_TOKENS,
  type HostEvent,
  type PriceTableStatus,
  type UsageBreakdownBy,
  type UsageBreakdownRow,
  type UsageFilter,
  type UsageRange,
  type UsageSummary,
} from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createUsageView, pricesLine, type UsageView } from './usage-view.ts';
import {
  USAGE_BY_KEY,
  USAGE_FILTER_KEY,
  USAGE_RANGE_KEY,
  USAGE_TAB_KEY,
} from './usage-prefs.ts';

const PRICES: PriceTableStatus = {
  source: 'downloaded',
  updatedAt: '2026-12-11T09:12:00.000Z',
  models: 600,
  checkedAt: '2026-12-11T09:12:00.000Z',
  error: null,
  refreshing: false,
};

const GAME = '00000000-0000-4000-8000-00000000000a';
const RUN = '00000000-0000-4000-8000-00000000000b';

/** A breakdown row of `usd` dollars, a thousand tokens to the dollar. */
function row(
  key: string,
  name: string,
  usd: number,
  extra: Partial<UsageBreakdownRow> = {},
): UsageBreakdownRow {
  return {
    key,
    name,
    tools: ['claude'],
    sessions: 1,
    tokens: { ...NO_TOKENS, input: 1000 * usd },
    cost: { ...NO_COST, usd, pricedTokens: 1000 * usd },
    opens: null,
    ...extra,
  };
}

const ROWS: Record<UsageBreakdownBy, UsageBreakdownRow[]> = {
  model: [row('claude-opus-5-5', 'claude-opus-5-5', 1)],
  project: [row(GAME, 'Game', 1, { opens: { kind: 'project', id: GAME } })],
  tool: [
    row('claude', 'Claude Code', 1, { opens: { kind: 'tool', id: 'claude' } }),
  ],
  account: [
    row('claude', 'Claude Code', 1, {
      opens: { kind: 'account', id: 'claude' },
    }),
  ],
  day: [row('2026-12-11T12:00:00.000Z', '', 1)],
  top: [
    row(`run:${RUN}`, 'Fix the menu', 1, {
      opens: { kind: 'run', id: RUN },
      session: { kind: 'run', project: 'Game' },
    }),
  ],
};

function summary(
  range: UsageRange,
  usd: number,
  turns = 3,
  by: UsageBreakdownBy = 'model',
  filter: UsageFilter = {},
): UsageSummary {
  return {
    range,
    filter,
    outside: true,
    breakdown: { by, rows: ROWS[by] },
    plans: null,
    choices: {
      tools: ['claude'],
      projects: [
        { id: GAME, name: 'Game' },
        { id: null, name: 'No project' },
      ],
      accounts: [{ id: 'claude', name: 'Claude Code' }],
    },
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
    filter: UsageFilter;
    by: UsageBreakdownBy;
    answer(summary: UsageSummary): void;
    fail(error: Error): void;
  }[] = [];
  const copied: string[] = [];
  let listener: (event: HostEvent) => void = () => {};
  const calls: string[] = [];
  const api = {
    call: (
      method: string,
      params: { range: UsageRange; filter: UsageFilter; by: UsageBreakdownBy },
    ) => {
      calls.push(method);
      if (method === 'usage.prices') return Promise.resolve(PRICES);
      return new Promise((resolve, reject) =>
        asked.push({ ...params, answer: resolve, fail: reject }),
      );
    },
    copyText: (text: string) => {
      copied.push(text);
      return Promise.resolve();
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
  const plansChanged = () =>
    listener({ type: 'event', event: 'usage.plansChanged', data: {} });
  const pricesAsked = () => calls.filter((m) => m === 'usage.prices').length;
  /** Answers the last question as asked, with `usd` spent. */
  const answer = (usd = 1) => {
    const last = asked.at(-1);
    last?.answer(summary(last.range, usd, 3, last.by, last.filter));
  };
  return {
    api,
    asked,
    copied,
    answer,
    spent,
    prices,
    pricesAsked,
    plansChanged,
  };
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
  const openPlans = vi.fn();
  const openRuns = vi.fn();
  const openRun = vi.fn();
  const openConversation = vi.fn();
  const showNotice = vi.fn();
  const view = createUsageView({
    root,
    api: host.api,
    storage,
    openPrices,
    openPlans,
    openRuns,
    openRun,
    openConversation,
    showNotice,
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
  const picker = (name: string) =>
    [
      ...root.querySelectorAll<HTMLButtonElement & { value: string }>(
        '.usage-filter',
      ),
    ]
      .find((each) => each.textContent.startsWith(name))
      ?.querySelector<HTMLButtonElement & { value: string }>('.picker');
  return {
    root,
    view,
    text,
    press,
    picker,
    openPrices,
    openPlans,
    openRuns,
    openRun,
    showNotice,
    storage,
  };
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
    expect(pressed).toEqual(['7 days', 'Tokens', 'Everywhere', 'Model']);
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

  it('sets this month’s use beside the plans’ prices on Cost only, and loads again when a price changes', async () => {
    vi.useFakeTimers();
    const host = fakeHost();
    const { root, text, press, openPlans } = open(host);
    const plans = root.querySelector<HTMLElement>('.usage-plans');
    host.asked[0]?.answer(summary('30d', 5));
    await vi.advanceTimersByTimeAsync(0);
    expect(plans?.hidden).toBe(true);

    host.plansChanged();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(host.asked).toHaveLength(2);
    host.asked[1]?.answer({
      ...summary('30d', 5),
      plans: {
        usd: 300,
        accounts: 2,
        monthStart: '2026-12-01T00:00:00.000Z',
        cost: { ...NO_COST, usd: 3032.41, pricedTokens: 1 },
      },
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(plans?.hidden).toBe(false);
    expect(text('.usage-plans span')).toBe(
      '$3,032.41 of API use this month on $300.00 of plans, 10.1× what they cost',
    );
    press('Plan prices');
    expect(openPlans).toHaveBeenCalled();
    press('Tokens');
    expect(plans?.hidden).toBe(true);
  });
});

describe('the Usage view’s breakdown and filters', () => {
  it('asks for the breakdown chosen, and keeps it and the filters across a restart', async () => {
    const host = fakeHost();
    const first = open(host);
    expect(host.asked[0]).toMatchObject({ filter: {}, by: 'model' });
    host.answer();
    await settled();
    first.press('Project');
    expect(host.asked[1]).toMatchObject({ by: 'project' });
    host.answer();
    await settled();
    const project = first.picker('Project');
    expect(project?.textContent).toBe('All projects');
    project!.value = GAME;
    project!.dispatchEvent(new Event('change'));
    expect(host.asked[2]).toMatchObject({ filter: { project: GAME } });
    expect(first.storage.getItem(USAGE_BY_KEY)).toBe('project');
    expect(JSON.parse(first.storage.getItem(USAGE_FILTER_KEY) ?? '')).toEqual({
      project: GAME,
    });
    first.view.hide();

    const again = fakeHost();
    const second = open(again, first.storage);
    expect(again.asked[0]).toMatchObject({
      filter: { project: GAME },
      by: 'project',
    });
    again.answer();
    await settled();
    expect(second.picker('Project')?.textContent).toBe('Game');
  });

  it('counts work done everywhere or in Ariadne only, while outside use counts', async () => {
    const host = fakeHost();
    const view = open(host);
    host.answer();
    await settled();
    const source = view.root.querySelector<HTMLElement>('.usage-source')!;
    expect(source.hidden).toBe(false);
    view.press('Ariadne only');
    expect(host.asked.at(-1)).toMatchObject({ filter: { source: 'ariadne' } });
    host.answer();
    await settled();
    expect(source.querySelector('[aria-pressed="true"]')?.textContent).toBe(
      'Ariadne only',
    );
    view.press('Everywhere');
    expect(host.asked.at(-1)).toMatchObject({ filter: {} });
    // Turned off in Settings: only Ariadne's work counts, so no switch.
    const last = host.asked.at(-1)!;
    last.answer({
      ...summary(last.range, 1, 3, last.by, last.filter),
      outside: false,
    });
    await settled();
    expect(source.hidden).toBe(true);
  });

  it('draws a line per row with its cost, share and tokens', async () => {
    const host = fakeHost();
    const { root, text } = open(host);
    host.answer(2);
    await settled();
    expect(text('.usage-breakdown-table thead')).toBe('#ModelCostShareTokens');
    const cells = [
      ...root.querySelectorAll('.usage-breakdown-table tbody td'),
    ].map((each) => each.textContent);
    expect(cells).toEqual([
      '1',
      'claude-opus-5-5Claude Code',
      '$1.00',
      '50%',
      '1K',
    ]);
  });

  it('shows a project’s usage by model when its row is clicked, with the keys on its filter', async () => {
    const host = fakeHost();
    const { root, press, picker } = open(host);
    host.answer();
    await settled();
    press('Project');
    host.answer();
    await settled();
    press('Game');
    expect(host.asked.at(-1)).toMatchObject({
      filter: { project: GAME },
      by: 'model',
    });
    expect(document.activeElement).toBe(picker('Project'));
    const pressed = root.querySelector(
      '[aria-label="Break down by"] [aria-pressed="true"]',
    );
    expect(pressed?.textContent).toBe('Model');
  });

  it('keeps the keys on a row while the figures load again', async () => {
    vi.useFakeTimers();
    const host = fakeHost();
    const { root, press } = open(host);
    host.answer();
    await vi.advanceTimersByTimeAsync(0);
    press('Top runs');
    host.answer();
    await vi.advanceTimersByTimeAsync(0);
    const row = () =>
      root.querySelector<HTMLButtonElement>('button.usage-line-name');
    const before = row();
    before?.focus();
    host.spent();
    await vi.advanceTimersByTimeAsync(2000);
    host.answer(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(row()).not.toBe(before);
    expect(document.activeElement).toBe(row());
  });

  it('opens a run from the top runs and chats', async () => {
    const host = fakeHost();
    const { press, openRun } = open(host);
    host.answer();
    await settled();
    press('Top runs');
    host.answer();
    await settled();
    press('Fix the menu');
    expect(openRun).toHaveBeenCalledWith(RUN);
  });

  it('copies the breakdown shown as CSV', async () => {
    const host = fakeHost();
    const { press, showNotice } = open(host);
    host.answer();
    await settled();
    press('Copy as CSV');
    await settled();
    expect(host.copied[0]?.split('\r\n')[0]).toBe(
      'Model,Tools,Sessions,Cost (USD),Share of cost (%),Tokens,Input,Cache read,Cache write,Output,Reasoning',
    );
    expect(host.copied[0]?.split('\r\n')[1]).toBe(
      'claude-opus-5-5,Claude Code,1,1,100,1000,1000,0,0,0,0',
    );
    expect(showNotice).toHaveBeenCalledWith('Copied 1 row as CSV');
  });

  it('says when the filters leave nothing, and clears them', async () => {
    const host = fakeHost();
    const storage = memoryStorage();
    storage.setItem(USAGE_FILTER_KEY, JSON.stringify({ tool: 'codex' }));
    const { text, press, picker } = open(host, storage);
    host.asked[0]?.answer({
      ...summary('30d', 0, 0, 'model', { tool: 'codex' }),
      tools: [],
    });
    await settled();
    expect(text('.empty-state-text')).toBe(
      'No AI work in the last 30 days for these filters.',
    );
    press('Clear filters');
    expect(host.asked.at(-1)).toMatchObject({ filter: {} });
    expect(document.activeElement).toBe(picker('Project'));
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
