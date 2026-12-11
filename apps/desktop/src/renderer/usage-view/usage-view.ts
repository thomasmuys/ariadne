import {
  UsageRange,
  type HostEvent,
  type PriceTableStatus,
  type UsageSummary,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { errorText } from '../error-text.ts';
import { versionTime } from '../history.ts';
import { latestAnswer } from '../latest-answer.ts';
import type { MainAreaView } from '../main-view.ts';
import { createUsageFrame } from './usage-frame.ts';
import {
  emptyText,
  USAGE_TABS,
  usageFigures,
  type UsageTab,
} from './usage-figures.ts';

/** Where the range and tab chosen last are kept across restarts. */
export const USAGE_RANGE_KEY = 'ariadne.usage.range';
export const USAGE_TAB_KEY = 'ariadne.usage.tab';

/** Least time between two loads while a run spends tokens. */
const REFRESH_MS = 2_000;
/** How often the view checks whether the last bucket has ended. */
const TICK_MS = 60_000;

export interface UsageViewOptions {
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call' | 'onHostEvent'>;
  /** Opens Settings › Usage, where the prices are. */
  openPrices(): void;
  /** Opens Agent runs, for the empty state. */
  openRuns(): void;
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  now?: () => Date;
}

export interface UsageView extends MainAreaView<never> {
  show(): void;
  /** Shows another range, and keeps it. */
  showRange(range: UsageRange): void;
  /** Counts in cost or tokens, and keeps it. */
  showTab(tab: UsageTab): void;
  setConnected(connected: boolean): void;
}

function stored<T extends string>(
  storage: Pick<Storage, 'getItem'>,
  key: string,
  choices: readonly T[],
  fallback: T,
): T {
  try {
    const value = storage.getItem(key);
    return choices.find((choice) => choice === value) ?? fallback;
  } catch {
    // Storage unavailable: start on the default.
    return fallback;
  }
}

/**
 * Hears when tokens are spent, and when the price table changes (not when
 * an update of it only starts or ends).
 */
function followUsage(
  api: Pick<AriadneBridge, 'onHostEvent'>,
  on: { spent(): void; pricesChanged(): void },
): void {
  let pricesSeen: string | undefined;
  api.onHostEvent((event: HostEvent) => {
    if (event.event === 'usage.spent') on.spent();
    else if (event.event === 'usage.pricesChanged') {
      const table = `${event.data.source} ${event.data.updatedAt}`;
      if (pricesSeen !== undefined && table !== pricesSeen) on.pricesChanged();
      pricesSeen = table;
    }
  });
}

/**
 * Runs `work` when asked, but never sooner than `gapMs` after it last ran,
 * however often it is asked meanwhile.
 */
function spaced(work: () => void, gapMs: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last = 0;
  return {
    ask() {
      if (timer !== undefined) return;
      timer = setTimeout(work, Math.max(0, last + gapMs - Date.now()));
    },
    /** `work` ran, whoever started it. */
    ran() {
      clearTimeout(timer);
      timer = undefined;
      last = Date.now();
    },
    cancel() {
      clearTimeout(timer);
      timer = undefined;
    },
  };
}

/** Whether the last bar of `summary` is over: a new hour or day began. */
function ended(summary: UsageSummary | undefined, now: Date): boolean {
  const end = summary?.buckets.at(-1)?.end;
  return end !== undefined && now.toISOString() >= end;
}

function remember(
  storage: Pick<Storage, 'setItem'>,
  key: string,
  value: string,
): void {
  try {
    storage.setItem(key, value);
  } catch {
    // Storage unavailable: the choice holds until the window closes.
  }
}

/** Where the prices come from, short, for the line under the header. */
export function pricesLine(status: PriceTableStatus, now: Date): string {
  const when = versionTime(status.updatedAt, now);
  return status.source === 'downloaded'
    ? `Prices from LiteLLM, updated ${when}`
    : `Prices from LiteLLM, as of ${when}`;
}

/**
 * Usage: what AI work spent over the last day, week, month or three, at
 * API prices or in tokens, per tool and per day. It loads again as runs
 * and chats spend, at most every two seconds, without touching the
 * switches or the bar pointed at.
 */
export function createUsageView(options: UsageViewOptions): UsageView {
  const { root, api } = options;
  const storage = options.storage ?? localStorage;
  const now = options.now ?? (() => new Date());
  let visible = false;
  let connected = true;
  let range = stored(storage, USAGE_RANGE_KEY, UsageRange.options, '30d');
  let tab = stored(storage, USAGE_TAB_KEY, USAGE_TABS, 'cost');
  let summary: UsageSummary | undefined;
  /** Newer usage is waiting to be loaded. */
  let stale = true;
  let tick: ReturnType<typeof setInterval> | undefined;
  const soon = spaced(() => load(), REFRESH_MS);
  const loads = latestAnswer(() => visible);
  const priceLoads = latestAnswer(() => visible);

  const frame = createUsageFrame({
    root,
    tab: () => tab,
    chooseRange: (next) => showRange(next),
    chooseTab: (next) => showTab(next),
    retry: () => load(),
    openPrices: options.openPrices,
    openRuns: options.openRuns,
  });

  function draw(): void {
    frame.mark(range, tab);
    if (!summary) return;
    const nothing = summary.turns === 0;
    frame.showEmpty(nothing ? emptyText(range) : undefined);
    if (!nothing) frame.draw(usageFigures(summary, tab));
  }

  function load(): void {
    if (!visible) return;
    soon.ran();
    stale = false;
    const asked = loads.ask();
    const wanted = range;
    // Keep the figures shown while a refresh is on its way; say so only
    // when there are none yet or the range changed.
    if (summary?.range !== wanted) frame.showStatus('loading');
    api
      .call('usage.summary', { range: wanted })
      .then((answer) => {
        if (asked.stale()) return;
        summary = answer;
        frame.showStatus('idle');
        draw();
      })
      .catch((error: unknown) => {
        if (asked.stale()) return;
        frame.showStatus({ error: errorText(error) });
      });
  }

  function loadPrices(): void {
    const asked = priceLoads.ask();
    api
      .call('usage.prices')
      .then((status) => {
        if (!asked.stale()) frame.showPrices(pricesLine(status, now()));
      })
      .catch(() => {
        // The line is an extra: without it, the figures still show.
        if (!asked.stale()) frame.showPrices('');
      });
  }

  /** Loads again soon: at once, or two seconds after the last load. */
  function refreshSoon(): void {
    stale = true;
    if (visible) soon.ask();
  }

  function showRange(next: UsageRange): void {
    range = next;
    remember(storage, USAGE_RANGE_KEY, next);
    frame.mark(range, tab);
    load();
  }

  function showTab(next: UsageTab): void {
    tab = next;
    remember(storage, USAGE_TAB_KEY, next);
    draw();
  }

  followUsage(api, {
    spent: refreshSoon,
    pricesChanged() {
      refreshSoon();
      if (visible) loadPrices();
    },
  });

  frame.mark(range, tab);
  frame.showStatus('loading');

  return {
    get visible() {
      return visible;
    },
    show() {
      visible = true;
      root.hidden = false;
      frame.title.focus();
      loadPrices();
      if (stale || summary?.range !== range) load();
      clearInterval(tick);
      // A new hour or day moves every bar.
      tick = setInterval(() => {
        if (ended(summary, now())) refreshSoon();
      }, TICK_MS);
    },
    hide() {
      visible = false;
      root.hidden = true;
      clearInterval(tick);
      soon.cancel();
      loads.drop();
      priceLoads.drop();
      // Whatever was spent meanwhile shows at the next open.
      stale = true;
    },
    showRange,
    showTab,
    setConnected(next) {
      if (next && !connected) refreshSoon();
      connected = next;
    },
  };
}
