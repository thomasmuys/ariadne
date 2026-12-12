// @vitest-environment happy-dom
import type {
  HostEvent,
  UsageLimits,
  UsageRange,
  UsageSummary,
} from '@ariadne/contracts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createUsageView, type UsageView } from './usage-view.ts';
import { USAGE_TAB_KEY } from './usage-prefs.ts';

const NOW = new Date('2026-12-11T16:58:00');
const at = (time: string) => new Date(`2026-12-11T${time}`).toISOString();

const LIMITS: UsageLimits = {
  range: '30d',
  accounts: [
    {
      tool: 'claude',
      account: 'claude',
      accountName: 'Personal',
      plan: null,
      windows: [
        {
          id: 'five_hour',
          name: 'Five hours',
          usedPercent: 42,
          resetsAt: at('18:30:00'),
          status: 'allowed',
          asOf: at('16:58:00'),
        },
        {
          id: 'seven_day_opus',
          name: 'Week, Opus',
          usedPercent: 85,
          resetsAt: new Date('2026-12-14T09:00:00').toISOString(),
          status: 'warning',
          asOf: at('16:50:00'),
        },
      ],
      problem: null,
    },
    {
      tool: 'codex',
      account: 'codex',
      accountName: 'Personal',
      plan: 'Pro plan',
      windows: [],
      problem: null,
    },
  ],
  unreported: [{ tool: 'gemini', fiveHours: 3_200_000, week: 61_000_000 }],
  hits: [
    {
      tool: 'codex',
      account: 'codex',
      accountName: 'Personal',
      window: 'Five hours',
      reachedAt: new Date('2026-12-08T14:12:00').toISOString(),
      resetsAt: new Date('2026-12-08T15:45:00').toISOString(),
      runs: 2,
    },
  ],
};

/** A host that answers limits at once and summaries never. */
function fakeHost(limits: UsageLimits = LIMITS) {
  const calls: { method: string; params: unknown }[] = [];
  let listener: (event: HostEvent) => void = () => {};
  const api = {
    call: (method: string, params: { range: UsageRange }) => {
      calls.push({ method, params });
      if (method === 'usage.limits')
        return Promise.resolve({ ...limits, range: params.range });
      if (method === 'usage.prices') return new Promise(() => {});
      return new Promise<UsageSummary>(() => {});
    },
    copyText: () => Promise.resolve(),
    onHostEvent: (on: (event: HostEvent) => void) => {
      listener = on;
      return () => (listener = () => {});
    },
  } as unknown as Parameters<typeof createUsageView>[0]['api'];
  return {
    api,
    calls,
    asked: (method: string) =>
      calls.filter((call) => call.method === method).map((call) => call.params),
    changed: () =>
      listener({
        type: 'event',
        event: 'usage.limitsChanged',
        data: { at: NOW.toISOString() },
      }),
  };
}

/** A time as this computer's locale writes it, as the view does. */
const time = (iso: string) =>
  new Intl.DateTimeFormat(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(iso));
const shortDay = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short' }).format(
    new Date(iso),
  );

const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

let shown: UsageView | undefined;
afterEach(() => {
  shown?.hide();
  shown = undefined;
  document.body.replaceChildren();
  vi.useRealTimers();
});

function open(host: ReturnType<typeof fakeHost>, tab = 'limits') {
  const root = document.createElement('section');
  document.body.append(root);
  const kept = new Map([[USAGE_TAB_KEY, tab]]);
  const view = createUsageView({
    root,
    api: host.api,
    storage: {
      getItem: (key) => kept.get(key) ?? null,
      setItem: (key, value) => void kept.set(key, value),
    },
    openPrices: vi.fn(),
    openPlans: vi.fn(),
    openRuns: vi.fn(),
    openRun: vi.fn(),
    openConversation: vi.fn(),
    showNotice: vi.fn(),
    now: () => NOW,
  });
  view.show();
  shown = view;
  const texts = (selector: string) =>
    [...root.querySelectorAll(selector)].map((each) => each.textContent);
  const press = (name: string) =>
    [...root.querySelectorAll('button')]
      .find((each) => each.textContent === name)
      ?.click();
  return { root, view, texts, press };
}

describe("the Usage view's Limits tab", () => {
  it("shows each account's windows with their use and reset, and no summary", async () => {
    const host = fakeHost();
    const { root, texts } = open(host);
    await settled();
    expect(host.asked('usage.limits')).toEqual([{ range: '30d' }]);
    expect(host.asked('usage.summary')).toEqual([]);
    expect(texts('.usage-limit-tool')).toEqual([
      'Claude Code',
      'Codex',
      'Gemini CLI',
    ]);
    expect(texts('.usage-limit-detail')).toEqual([
      'Personal',
      'Personal · Pro plan',
    ]);
    expect(texts('.usage-limit-as-of')).toEqual([
      `as of ${time(at('16:58:00'))}`,
      '',
    ]);
    expect(texts('.usage-window-name')).toEqual(['Five hours', 'Week, Opus']);
    expect(texts('.usage-window-percent')).toEqual(['42%', '85%']);
    const monday = new Date('2026-12-14T09:00:00');
    expect(texts('.usage-window-reset')).toEqual([
      `Resets today ${time(at('18:30:00'))}`,
      `Resets ${new Intl.DateTimeFormat(undefined, { weekday: 'short' }).format(monday)} ${time(monday.toISOString())}`,
    ]);
    // 80 % or more stands out.
    expect(
      [...root.querySelectorAll('.usage-window')].map((each) =>
        each.classList.contains('high'),
      ),
    ).toEqual([false, true]);
    const meter = root.querySelector('[role="meter"]');
    expect(meter?.getAttribute('aria-valuenow')).toBe('42');
    expect(meter?.getAttribute('aria-label')).toBe(
      `Five hours: 42% used, Resets today ${time(at('18:30:00'))}`,
    );
    expect(texts('.usage-limit-note')).toEqual([
      'Codex hasn’t reported this account’s limits yet. They show after its next run, or when Codex can be asked.',
      'This tool doesn’t report its limits. Use in the last five hours: 3.2M tokens · last 7 days: 61M tokens.',
    ]);
    expect(root.querySelector('.usage-filters')?.hasAttribute('hidden')).toBe(
      true,
    );
  });

  it('lists the limits reached in the range, with how long each lasted', async () => {
    const host = fakeHost();
    const { root, texts, press } = open(host);
    await settled();
    expect(texts('.usage-limit-reached .usage-heading')).toEqual([
      'Limits reached in the last 30 days',
    ]);
    expect(
      [...root.querySelectorAll('.usage-limit-hits tbody td')].map(
        (cell) => cell.textContent,
      ),
    ).toEqual([
      'Codex · Personal',
      'Five hours',
      `${shortDay(LIMITS.hits[0]!.reachedAt)} ${time(LIMITS.hits[0]!.reachedAt)}`,
      '1 h 33 min',
      '2',
    ]);
    press('7 days');
    await settled();
    expect(host.asked('usage.limits').at(-1)).toEqual({ range: '7d' });
    expect(texts('.usage-limit-reached .usage-heading')).toEqual([
      'Limits reached in the last 7 days',
    ]);
  });

  it('loads again as the tools report, at most every two seconds', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval', 'Date'] });
    vi.setSystemTime(NOW);
    const host = fakeHost();
    open(host);
    await vi.advanceTimersByTimeAsync(0);
    host.changed();
    host.changed();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(host.asked('usage.limits')).toHaveLength(2);
  });

  it('switches between the figures and the limits', async () => {
    const host = fakeHost();
    const { root, press } = open(host, 'cost');
    await settled();
    expect(host.asked('usage.limits')).toEqual([]);
    press('Limits');
    await settled();
    expect(host.asked('usage.limits')).toHaveLength(1);
    expect(root.querySelector('.usage-figures')?.hasAttribute('hidden')).toBe(
      true,
    );
    press('Cost');
    expect(
      root.querySelector('.usage-limits-tab')?.hasAttribute('hidden'),
    ).toBe(true);
    // The first summary never came: the figures ask again.
    expect(host.asked('usage.summary')).toHaveLength(2);
  });

  it('says what will show when nothing reported limits yet', async () => {
    const host = fakeHost({
      ...LIMITS,
      accounts: [],
      unreported: [],
      hits: [],
    });
    const { texts } = open(host);
    await settled();
    expect(texts('.usage-limit-note')).toEqual([
      'No limits to show yet. Claude Code and Codex report their plan’s five-hour and weekly windows as they work: run an agent or ask the assistant, and they show here.',
      'No limit was reached in this range.',
    ]);
  });
});
