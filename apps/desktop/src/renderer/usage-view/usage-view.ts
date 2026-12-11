import type {
  HostEvent,
  PriceTableStatus,
  UsageBreakdownBy,
  UsageRange,
  UsageSummary,
} from '@ariadne/contracts';
import type { AriadneBridge } from '../../ipc.ts';
import { errorText } from '../error-text.ts';
import { versionTime } from '../history.ts';
import { latestAnswer } from '../latest-answer.ts';
import type { MainAreaView } from '../main-view.ts';
import type { ShowNotice } from '../notice.ts';
import { createBreakdownPart } from './usage-breakdown-part.ts';
import { createUsageFrame, type UsageFrame } from './usage-frame.ts';
import { isFiltered, type SourceChoice } from './usage-filters.ts';
import { emptyText, usageFigures, type UsageTab } from './usage-figures.ts';
import { UsagePrefs } from './usage-prefs.ts';

/** Least time between two loads while a run spends tokens. */
const REFRESH_MS = 2_000;
/** How often the view checks whether the last bucket has ended. */
const TICK_MS = 60_000;

export interface UsageViewOptions {
  root: HTMLElement;
  api: Pick<AriadneBridge, 'call' | 'onHostEvent' | 'copyText'>;
  /** Opens Settings › Usage, where the prices are. */
  openPrices(): void;
  /** Opens Agent runs, for the empty state. */
  openRuns(): void;
  /** Opens a run or a chat from the top runs and chats. */
  openRun(id: string): void;
  openConversation(id: string): void;
  /** Says what Copy as CSV did. */
  showNotice: ShowNotice;
  storage?: Pick<Storage, 'getItem' | 'setItem'>;
  now?: () => Date;
}

export interface UsageView extends MainAreaView<never> {
  show(): void;
  /** Shows another range, and keeps it. */
  showRange(range: UsageRange): void;
  /** Counts in cost or tokens, and keeps it. */
  showTab(tab: UsageTab): void;
  /** Breaks down by model, project, tool, account, day or top runs. */
  showBreakdown(by: UsageBreakdownBy): void;
  /** Shows everything again, and keeps that. */
  clearFilters(): void;
  /** Counts work done anywhere on this computer, or in Ariadne only. */
  showSource(where: SourceChoice): void;
  /** Copies the breakdown shown as CSV. */
  copyCsv(): void;
  setConnected(connected: boolean): void;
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

/** Where the prices come from, short, for the line under the header. */
export function pricesLine(status: PriceTableStatus, now: Date): string {
  const when = versionTime(status.updatedAt, now);
  return status.source === 'downloaded'
    ? `Prices from LiteLLM, updated ${when}`
    : `Prices from LiteLLM, as of ${when}`;
}

/** Whether `shown` counts what is asked for now, whatever its breakdown. */
function counts(shown: UsageSummary | undefined, prefs: UsagePrefs): boolean {
  return (
    shown?.range === prefs.range &&
    JSON.stringify(shown.filter) === JSON.stringify(prefs.filter)
  );
}

/** Whether `shown` is what is asked for now, its breakdown too. */
function answers(shown: UsageSummary | undefined, prefs: UsagePrefs): boolean {
  return counts(shown, prefs) && shown?.breakdown.by === prefs.by;
}

/** What the view does through its filters and breakdown. */
function partActions(
  part: ReturnType<typeof createBreakdownPart>,
): Pick<
  UsageView,
  'showBreakdown' | 'clearFilters' | 'showSource' | 'copyCsv'
> {
  const { showBreakdown, clearFilters, showSource, copyCsv } = part;
  return { showBreakdown, clearFilters, showSource, copyCsv };
}

/** Whether the filters chosen leave out anything `shown` could count. */
function filtered(prefs: UsagePrefs, shown: UsageSummary | undefined) {
  return isFiltered(prefs.filter, shown?.outside);
}

/** What the view says when nothing was spent, and its button's words. */
function emptyOf(prefs: UsagePrefs, shown: UsageSummary) {
  const narrowed = filtered(prefs, shown);
  return {
    text: emptyText(prefs.range, narrowed),
    action: narrowed ? 'Clear filters' : 'Open agent runs',
  };
}

/** Loads the price line, keeping only the latest answer while it shows. */
function pricesLoader(
  api: Pick<AriadneBridge, 'call'>,
  frame: Pick<UsageFrame, 'showPrices'>,
  now: () => Date,
  visible: () => boolean,
) {
  const show = (text: string) => frame.showPrices(text);
  const loads = latestAnswer(visible);
  const load = () => {
    const asked = loads.ask();
    api
      .call('usage.prices')
      .then((status) => {
        if (!asked.stale()) show(pricesLine(status, now()));
      })
      .catch(() => {
        // The line is an extra: without it, the figures still show.
        if (!asked.stale()) show('');
      });
  };
  return Object.assign(load, { drop: () => loads.drop() });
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
  const prefs = new UsagePrefs(storage);
  let summary: UsageSummary | undefined;
  /** Newer usage is waiting to be loaded. */
  let stale = true;
  let tick: ReturnType<typeof setInterval> | undefined;
  const soon = spaced(() => load(), REFRESH_MS);
  const loads = latestAnswer(() => visible);
  const part = createBreakdownPart({
    ...options,
    prefs,
    shown: () => summary,
    visible: () => visible,
    reload: () => showRange(prefs.range),
  });
  const frame = createUsageFrame({
    root,
    tab: () => prefs.tab,
    chooseRange: (next) => showRange(next),
    chooseTab: (next) => showTab(next),
    retry: () => load(),
    openPrices: options.openPrices,
    emptyAction: () =>
      filtered(prefs, summary) ? part.clearFilters() : options.openRuns(),
    filters: part.filters,
    breakdown: part.breakdown,
  });
  const loadPrices = pricesLoader(api, frame, now, () => visible);

  function mark(): void {
    frame.mark(prefs.range, prefs.tab);
    part.mark(summary);
  }

  function draw(): void {
    mark();
    if (!summary) return;
    const nothing = summary.turns === 0;
    frame.showEmpty(nothing ? emptyOf(prefs, summary) : undefined);
    if (nothing) return;
    frame.draw(usageFigures(summary, prefs.tab));
    part.draw(summary);
  }

  function load(): void {
    if (!visible) return;
    soon.ran();
    stale = false;
    const asked = loads.ask();
    // Say so only when the figures shown count something else, or none.
    if (!counts(summary, prefs)) frame.showStatus('loading');
    api.call('usage.summary', prefs.asked).then(
      (answer) => {
        if (asked.stale()) return;
        summary = answer;
        frame.showStatus('idle');
        draw();
      },
      (error: unknown) => {
        if (!asked.stale()) frame.showStatus({ error: errorText(error) });
      },
    );
  }

  /** Loads again soon: at once, or two seconds after the last load. */
  function refreshSoon(): void {
    stale = true;
    if (visible) soon.ask();
  }

  function showRange(next: UsageRange): void {
    prefs.range = next;
    mark();
    load();
  }

  function showTab(next: UsageTab): void {
    prefs.tab = next;
    draw();
  }

  followUsage(api, {
    spent: refreshSoon,
    pricesChanged() {
      refreshSoon();
      if (visible) loadPrices();
    },
  });

  mark();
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
      if (stale || !answers(summary, prefs)) load();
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
      loadPrices.drop();
      // Whatever was spent meanwhile shows at the next open.
      stale = true;
    },
    showRange,
    showTab,
    ...partActions(part),
    setConnected(next) {
      if (next && !connected) refreshSoon();
      connected = next;
    },
  };
}
