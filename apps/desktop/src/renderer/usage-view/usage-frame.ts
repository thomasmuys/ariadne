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
import {
  axisValue,
  barValue,
  RANGE_LABELS,
  TAB_LABELS,
  tokensShort,
  USAGE_TABS,
  type Figure,
  type TokenPart,
  type ToolRow,
  type UsageFigures,
  type UsageTab,
} from './usage-figures.ts';

/*
 * The Usage view's elements: the header with its range and Cost or Tokens
 * switches, the price line, the states, and the figures, drawn again from
 * each new summary without touching the switches.
 */

export interface UsageFrameOptions {
  root: HTMLElement;
  /** What the chart counts in, for its values' words. */
  tab(): UsageTab;
  chooseRange(range: UsageRange): void;
  chooseTab(tab: UsageTab): void;
  retry(): void;
  openPrices(): void;
  openRuns(): void;
}

export interface UsageFrame {
  readonly title: HTMLHeadingElement;
  readonly chart: StackedBars;
  /** Marks the chosen range and tab. */
  mark(range: UsageRange, tab: UsageTab): void;
  /** Where the prices come from, or '' to hide it. */
  showPrices(text: string): void;
  /** Loading, a problem with Try again, or nothing; figures stay below. */
  showStatus(state: 'loading' | 'idle' | { error: string }): void;
  /** The empty state in place of the figures, saying what it means. */
  showEmpty(text: string | undefined): void;
  draw(figures: UsageFigures): void;
}

/** A segmented switch of `choices`, pressed by `mark`. */
function segmented<T extends string>(
  label: string,
  choices: readonly T[],
  names: Record<T, string>,
  choose: (value: T) => void,
) {
  const buttons = choices.map((value) =>
    button(names[value], () => choose(value), { value }),
  );
  const group = el('div', { className: 'segmented' }, ...buttons);
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  return {
    group,
    mark(chosen: T) {
      for (const each of buttons)
        each.setAttribute('aria-pressed', String(each.value === chosen));
    },
  };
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

export function createUsageFrame(options: UsageFrameOptions): UsageFrame {
  const { root } = options;
  const ranges = segmented('Range', USAGE_RANGES, RANGE_LABELS, (range) =>
    options.chooseRange(range),
  );
  const tabs = segmented('Count in', USAGE_TABS, TAB_LABELS, (tab) =>
    options.chooseTab(tab),
  );
  const head = createViewHead(ranges.group, tabs.group);
  head.title.textContent = 'Usage';
  const prices = button('', () => options.openPrices(), {
    className: 'quiet small usage-prices',
    title: 'Open Settings › Usage',
  });
  const toolbar = createViewToolbar(prices);
  toolbar.classList.add('usage-toolbar');

  const statusText = el('span');
  const retry = button('Try again', () => options.retry(), {
    className: 'small',
  });
  const status = el('div', { className: 'usage-status' }, statusText, retry);
  status.setAttribute('role', 'status');

  const empty: EmptyState = createEmptyState({
    text: '',
    action: { label: 'Open agent runs', run: () => options.openRuns() },
    hidden: true,
  });

  const headline = el('p', { className: 'usage-headline' });
  const subline = el('p', { className: 'usage-subline' });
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
  const figures = el(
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
  );
  // Nothing to show until the first summary comes.
  figures.hidden = true;
  root.replaceChildren(head.element, toolbar, status, empty.element, figures);

  return {
    title: head.title,
    chart,
    mark(range, tab) {
      ranges.mark(range);
      tabs.mark(tab);
    },
    showPrices(text) {
      prices.textContent = text;
      prices.hidden = text === '';
    },
    showStatus(state) {
      status.hidden = state === 'idle';
      retry.hidden = typeof state !== 'object';
      status.classList.toggle('error', typeof state === 'object');
      statusText.textContent =
        typeof state === 'object'
          ? `Could not load usage: ${state.error}`
          : 'Loading usage…';
    },
    showEmpty(text) {
      empty.show(text !== undefined);
      if (text !== undefined) empty.say(text);
      figures.hidden = text !== undefined;
    },
    draw(next) {
      headline.textContent = next.headline;
      subline.textContent = next.subline;
      toolList.replaceChildren(...next.tools.map(toolItem));
      costNote.textContent = next.costNote;
      costNote.hidden = next.costNote === '';
      chartTitle.textContent = next.chartTitle;
      chart.relabel(next.chartTitle, next.columnHeading);
      chart.draw(next.chart);
      totals.replaceChildren(...next.totals.map(totalItem));
      typeBar.replaceChildren(shareBar(next.types));
      typeList.replaceChildren(...next.types.map(typeItem));
    },
  };
}
