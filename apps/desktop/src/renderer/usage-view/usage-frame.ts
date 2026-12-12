import type { UsageRange } from '@ariadne/contracts';
import { USAGE_RANGES } from '@ariadne/contracts';
import { shareBar } from '../chart/share-bar.ts';
import {
  createStackedBars,
  swatch,
  type StackedBars,
} from '../chart/stacked-bars.ts';
import { button, el } from '../dom.ts';
import { createEmptyState, type EmptyState } from '../empty-state.ts';
import { createViewHead, createViewToolbar } from '../view-head.ts';
import { segmented } from './segmented.ts';
import {
  axisValue,
  barValue,
  RANGE_LABELS,
  TAB_LABELS,
  tokensShort,
  VIEW_TABS,
  type Figure,
  type TokenPart,
  type ToolRow,
  type UsageFigures,
  type UsageTab,
  type ViewTab,
} from './usage-figures.ts';

/*
 * The Usage view's elements: the header with its range and Cost or Tokens
 * switches, the filters and the price line, the states, and the figures
 * down to the breakdown, drawn again from each new summary without
 * touching the switches.
 */

export interface UsageFrameOptions {
  root: HTMLElement;
  /** What the chart counts in, for its values' words. */
  tab(): UsageTab;
  chooseRange(range: UsageRange): void;
  chooseTab(tab: ViewTab): void;
  retry(): void;
  links: {
    /** Opens Settings › Usage, where the prices are. */
    openPrices(): void;
    /** Opens Settings › Usage at the plans' prices. */
    openPlans(): void;
  };
  /** The empty state's button: Open agent runs, or Clear filters. */
  emptyAction(): void;
  /** The filters, on the row under the header. */
  filters: HTMLElement;
  /** The breakdown, last of the figures. */
  breakdown: HTMLElement;
  /** The Limits tab, shown in place of the figures. */
  limits: HTMLElement;
}

export interface UsageFrame {
  readonly title: HTMLHeadingElement;
  readonly chart: StackedBars;
  /** Marks the chosen range and tab. */
  mark(range: UsageRange, tab: ViewTab): void;
  /**
   * Shows the Limits tab in place of the filters, the price line and the
   * figures, or those again.
   */
  showLimits(on: boolean): void;
  /** Where the prices come from, or '' to hide it. */
  showPrices(text: string): void;
  /** Loading, a problem with Try again, or nothing; figures stay below. */
  showStatus(state: 'loading' | 'idle' | { error: string }): void;
  /**
   * The empty state in place of the figures, saying what it means, with
   * its button's words.
   */
  showEmpty(empty: { text: string; action: string } | undefined): void;
  draw(figures: UsageFigures): void;
}

const heading = (text: string) =>
  el('h2', { className: 'usage-heading', textContent: text });

/** A tool's row: its colour, name, sessions and value, and its share. */
function toolItem(row: ToolRow): HTMLElement {
  return el(
    'li',
    { className: 'usage-tool' },
    swatch(row.color),
    el(
      'div',
      { className: 'usage-tool-text' },
      el(
        'div',
        { className: 'usage-tool-line' },
        el('span', { className: 'usage-tool-name', textContent: row.name }),
        el('span', {
          className: 'usage-tool-sessions',
          textContent: row.sessions,
        }),
        el('span', { className: 'usage-tool-value', textContent: row.value }),
      ),
      el(
        'div',
        { className: 'usage-tool-line' },
        el('span', { className: 'usage-tool-detail', textContent: row.detail }),
        shareBar([{ value: row.share, color: row.color }], 1),
      ),
    ),
  );
}

/** One of the Totals: its name, its value and a line under it. */
function totalItem(figure: Figure): HTMLElement {
  const value = el(
    'dd',
    {},
    el('span', {
      className: 'usage-total-value',
      textContent: figure.value,
    }),
  );
  if (figure.note)
    value.append(
      el('span', { className: 'usage-total-note', textContent: figure.note }),
    );
  return el(
    'div',
    { className: 'usage-total' },
    el('dt', { textContent: figure.label }),
    value,
  );
}

/** A type of token in the legend under its bar. */
function typeItem(part: TokenPart): HTMLElement {
  return el(
    'li',
    {},
    swatch(part.color),
    `${part.label} `,
    el('strong', { textContent: tokensShort(part.value) }),
  );
}

/** The figures: total, tools, chart, Totals, Tokens by type, breakdown. */
function createFigures(
  options: Pick<UsageFrameOptions, 'tab' | 'breakdown' | 'links'>,
) {
  const headline = el('p', { className: 'usage-headline' });
  const subline = el('p', { className: 'usage-subline' });
  const plansText = el('span');
  const plans = el(
    'p',
    { className: 'usage-plans', hidden: true },
    plansText,
    button('Plan prices', () => options.links.openPlans(), {
      className: 'quiet small',
      title: 'Open Settings › Usage',
    }),
  );
  const toolList = el('ul', { className: 'usage-tools' });
  const costNote = el('p', { className: 'usage-note' });
  const chartTitle = heading('');
  const chart = createStackedBars({
    label: '',
    columnHeading: 'Day',
    format: (value) => barValue(options.tab(), value),
    axisFormat: (value) => axisValue(options.tab(), value),
  });
  const totals = el('dl', { className: 'usage-totals' });
  const typeBar = el('div', { className: 'usage-types-bar' });
  const typeList = el('ul', { className: 'chart-legend usage-types' });
  const element = el(
    'div',
    { className: 'usage-figures' },
    el(
      'div',
      { className: 'usage-top' },
      el(
        'section',
        { className: 'usage-summary' },
        headline,
        subline,
        plans,
        toolList,
        costNote,
      ),
      el(
        'section',
        { className: 'usage-chart' },
        el('div', { className: 'usage-chart-head' }, chartTitle, chart.legend),
        chart.element,
      ),
    ),
    el('section', {}, heading('Totals'), totals),
    el('section', {}, heading('Tokens by type'), typeBar, typeList),
    options.breakdown,
  );
  function draw(next: UsageFigures): void {
    headline.textContent = next.headline;
    subline.textContent = next.subline;
    plansText.textContent = next.plans;
    plans.hidden = next.plans === '';
    toolList.replaceChildren(...next.tools.map(toolItem));
    costNote.textContent = next.costNote;
    costNote.hidden = next.costNote === '';
    chartTitle.textContent = next.chartTitle;
    chart.relabel(next.chartTitle, next.columnHeading);
    chart.draw(next.chart);
    totals.replaceChildren(...next.totals.map(totalItem));
    typeBar.replaceChildren(shareBar(next.types));
    typeList.replaceChildren(...next.types.map(typeItem));
  }
  return { element, chart, draw };
}

/** What the toolbar says on the Limits tab, in place of the filters. */
function limitsNote(): HTMLElement {
  const note = el('p', {
    className: 'usage-limits-note',
    textContent:
      'Claude Code reports its windows with each run and chat, Codex while it works and when this tab opens. Other tools don’t report theirs.',
  });
  note.hidden = true;
  return note;
}

export function createUsageFrame(options: UsageFrameOptions): UsageFrame {
  const { root } = options;
  const ranges = segmented('Range', USAGE_RANGES, RANGE_LABELS, (range) =>
    options.chooseRange(range),
  );
  const tabs = segmented('Show', VIEW_TABS, TAB_LABELS, (tab) =>
    options.chooseTab(tab),
  );
  const head = createViewHead(ranges.group, tabs.group);
  head.title.textContent = 'Usage';
  const prices = button('', () => options.links.openPrices(), {
    className: 'quiet small usage-prices',
    title: 'Open Settings › Usage',
  });
  const note = limitsNote();
  const toolbar = createViewToolbar(options.filters, prices, note);
  toolbar.classList.add('usage-toolbar');

  const statusText = el('span');
  const retry = button('Try again', () => options.retry(), {
    className: 'small',
  });
  const status = el('div', { className: 'usage-status' }, statusText, retry);
  status.setAttribute('role', 'status');

  const empty: EmptyState = createEmptyState({
    text: '',
    action: { label: 'Open agent runs', run: () => options.emptyAction() },
    hidden: true,
  });

  const figures = createFigures(options);
  // Nothing to show until the first summary comes.
  figures.element.hidden = true;
  root.replaceChildren(
    head.element,
    toolbar,
    status,
    empty.element,
    figures.element,
    options.limits,
  );
  let onLimits = false;
  /** What the price line says, kept while the Limits tab hides it. */
  let pricesText = '';

  return {
    title: head.title,
    chart: figures.chart,
    mark(range, tab) {
      ranges.mark(range);
      tabs.mark(tab);
    },
    showPrices(text) {
      pricesText = text;
      prices.textContent = text;
      prices.hidden = text === '' || onLimits;
    },
    showLimits(on) {
      onLimits = on;
      options.filters.hidden = on;
      note.hidden = !on;
      prices.hidden = on || pricesText === '';
      if (on) {
        status.hidden = true;
        empty.show(false);
        figures.element.hidden = true;
      }
    },
    showStatus(state) {
      status.hidden = state === 'idle' || onLimits;
      retry.hidden = typeof state !== 'object';
      status.classList.toggle('error', typeof state === 'object');
      statusText.textContent =
        typeof state === 'object'
          ? `Could not load usage: ${state.error}`
          : 'Loading usage…';
    },
    showEmpty(shown) {
      empty.show(shown !== undefined);
      if (shown) {
        empty.say(shown.text);
        if (empty.button) empty.button.textContent = shown.action;
      }
      figures.element.hidden = shown !== undefined;
    },
    draw: figures.draw,
  };
}
