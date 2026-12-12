import { el } from '../dom.ts';
import {
  layoutColumns,
  niceScale,
  roundedTop,
  type ColumnPlace,
  type PlotBox,
  type Scale,
} from './bar-layout.ts';

/*
 * A stacked bar chart of our own, drawn as SVG from theme colours: one
 * column per day or hour, one part per series. Pointing at a column or
 * moving through them with the arrow keys shows its values; screen
 * readers get the same numbers as a table.
 */

/** One thing counted, such as a tool, and its colour role (`chart-1`). */
export interface ChartSeries {
  label: string;
  color: string;
}

/** One bar: what it is (its tooltip and table row) and its values by series. */
interface ChartColumn {
  /** In full, such as `Thu 11 Dec`. */
  label: string;
  /** Short, under the axis, such as `11 Dec`. */
  tick: string;
  values: readonly number[];
}

export interface ChartData {
  series: readonly ChartSeries[];
  columns: readonly ChartColumn[];
}

export interface StackedBarsOptions {
  /** What the chart shows, its accessible name and table caption. */
  label: string;
  /** The table's heading over the columns' labels, such as `Day`. */
  columnHeading: string;
  /** A value in full, for the tooltip and the table. */
  format(value: number): string;
  /** A value on the axis, short. */
  axisFormat(value: number): string;
  /** The plot's height in pixels. */
  height?: number;
}

export interface StackedBars {
  readonly element: HTMLElement;
  /** The series and their colours, to place where the view wants it. */
  readonly legend: HTMLElement;
  /** Draws `data`, keeping the column pointed at or chosen with the keys. */
  draw(data: ChartData): void;
  /**
   * Says what the chart shows, when the view changes what it counts; the
   * next `draw` shows it.
   */
  relabel(label: string, columnHeading: string): void;
  dispose(): void;
}

const SVG = 'http://www.w3.org/2000/svg';
/** Room for the axis' numbers on the left and the labels below. */
const AXIS_WIDTH = 44;
const AXIS_HEIGHT = 20;
const TOP_ROOM = 6;
const BAR_RADIUS = 4;
/** Room a label centred under the last bar needs to stay inside. */
const EDGE_ROOM = 20;
/** The width drawn at before the chart is in the window. */
const FALLBACK_WIDTH = 600;

function svg<K extends keyof SVGElementTagNameMap>(
  tag: K,
  attributes: Record<string, string | number> = {},
): SVGElementTagNameMap[K] {
  const element = document.createElementNS(SVG, tag);
  for (const [name, value] of Object.entries(attributes))
    element.setAttribute(name, String(value));
  return element;
}

const total = (column: ChartColumn) =>
  column.values.reduce((sum, value) => sum + value, 0);

interface PlotInput {
  data: ChartData;
  places: readonly ColumnPlace[];
  scale: Scale;
  box: PlotBox;
  active: number | undefined;
  height: number;
  axisFormat(value: number): string;
}

function axisText(x: number, y: number, anchor: string, text: string) {
  const element = svg('text', {
    class: 'bar-chart-axis',
    x,
    y,
    'text-anchor': anchor,
  });
  element.textContent = text;
  return element;
}

/** The plot's marks: the band pointed at, gridlines, bars and axis labels. */
function plotParts(input: PlotInput): SVGElement[] {
  const { data, places, scale, box, active, height } = input;
  const parts: SVGElement[] = [];
  const band = active === undefined ? undefined : places[active];
  if (band)
    parts.push(
      svg('rect', {
        class: 'bar-chart-active',
        x: band.bandX,
        y: box.top,
        width: band.bandWidth,
        height: box.height,
      }),
    );
  for (const tick of scale.ticks) {
    const y = box.top + box.height - (tick / scale.max) * box.height;
    parts.push(
      svg('line', {
        class: tick === 0 ? 'bar-chart-base' : 'bar-chart-grid',
        x1: box.left,
        x2: box.left + box.width,
        y1: y,
        y2: y,
      }),
      axisText(box.left - 8, y + 4, 'end', input.axisFormat(tick)),
    );
  }
  for (const [at, place] of places.entries()) {
    parts.push(...barParts(place, data.series));
    if (place.labelled) {
      // The last label ends at the plot's edge rather than past it.
      const centre = place.bandX + place.bandWidth / 2;
      const atEdge = centre > box.left + box.width - EDGE_ROOM;
      parts.push(
        axisText(
          atEdge ? box.left + box.width : centre,
          height - 4,
          atEdge ? 'end' : 'middle',
          data.columns[at]?.tick ?? '',
        ),
      );
    }
  }
  return parts;
}

/** One bar's parts, the top one with round corners. */
function barParts(
  place: ColumnPlace,
  series: readonly ChartSeries[],
): SVGElement[] {
  return place.segments.map((segment) => {
    const shape = segment.top
      ? svg('path', {
          d: roundedTop(
            {
              x: place.barX,
              y: segment.y,
              width: place.barWidth,
              height: segment.height,
            },
            BAR_RADIUS,
          ),
        })
      : svg('rect', {
          x: place.barX,
          y: segment.y,
          width: place.barWidth,
          height: segment.height,
        });
    // Through the style object: the window's content policy refuses
    // style attributes.
    shape.style.fill = `var(--${series[segment.series]?.color ?? 'text-2'})`;
    return shape;
  });
}

/** The same numbers as a table, for screen readers. */
function tableParts(
  data: ChartData,
  columnHeading: string,
  format: (value: number) => string,
): HTMLElement[] {
  return [
    el(
      'thead',
      {},
      el(
        'tr',
        {},
        el('th', { scope: 'col', textContent: columnHeading }),
        ...data.series.map((series) =>
          el('th', { scope: 'col', textContent: series.label }),
        ),
        el('th', { scope: 'col', textContent: 'Total' }),
      ),
    ),
    el(
      'tbody',
      {},
      ...data.columns.map((column) =>
        el(
          'tr',
          {},
          el('th', { scope: 'row', textContent: column.label }),
          ...data.series.map((_, at) =>
            el('td', { textContent: format(column.values[at] ?? 0) }),
          ),
          el('td', { textContent: format(total(column)) }),
        ),
      ),
    ),
  ];
}

/** Calls `then` when `element` changes size; undefined where it can't tell. */
function whenResized(
  element: HTMLElement,
  then: () => void,
): ResizeObserver | undefined {
  if (typeof ResizeObserver === 'undefined') return undefined;
  const observer = new ResizeObserver(then);
  observer.observe(element);
  return observer;
}

function legendItems(series: readonly ChartSeries[]): HTMLElement[] {
  return series.map((each) => el('li', {}, swatch(each.color), each.label));
}

/** The column whose band holds `clientX`, if any. */
function columnAt(
  plot: HTMLElement,
  places: readonly ColumnPlace[],
  clientX: number,
): number | undefined {
  const x = clientX - plot.getBoundingClientRect().left;
  const found = places.findIndex(
    (place) => x >= place.bandX && x < place.bandX + place.bandWidth,
  );
  return found >= 0 ? found : undefined;
}

/** What a key moves the chosen column to; Escape lets go of it. */
function keyTargets(
  active: number | undefined,
  last: number,
): Record<string, number | undefined> {
  return {
    ArrowLeft: active === undefined ? last : Math.max(0, active - 1),
    ArrowRight: active === undefined ? last : Math.min(last, active + 1),
    Home: 0,
    End: last,
    Escape: undefined,
  };
}

interface Described {
  lines: [ChartSeries, string][];
  total: string;
}

/** A column in words: each series' value that is not zero, and the total. */
function describeColumn(
  series: readonly ChartSeries[],
  column: ChartColumn,
  format: (value: number) => string,
): Described {
  const lines: [ChartSeries, string][] = [];
  for (const [at, value] of column.values.entries()) {
    const each = series[at];
    if (each && value > 0) lines.push([each, format(value)]);
  }
  return { lines, total: format(total(column)) };
}

/** The tooltip's rows: the column's label, its values and the total. */
function tipParts(label: string, { lines, total: sum }: Described) {
  return [
    el('div', { className: 'bar-chart-tip-title', textContent: label }),
    ...lines.map(([series, value]) =>
      el(
        'div',
        { className: 'bar-chart-tip-row' },
        swatch(series.color),
        el('span', { textContent: series.label }),
        el('span', { className: 'bar-chart-tip-value', textContent: value }),
      ),
    ),
    el(
      'div',
      { className: 'bar-chart-tip-row bar-chart-tip-total' },
      el('span', { textContent: 'Total' }),
      el('span', { className: 'bar-chart-tip-value', textContent: sum }),
    ),
  ];
}

/** The chart's elements: the plot, its words for screen readers, the legend. */
function chartElements(height: number) {
  const drawing = svg('svg', { 'aria-hidden': 'true', height });
  drawing.classList.add('bar-chart-svg');
  const tip = el('div', { className: 'bar-chart-tip', hidden: true });
  const hintId = `bar-chart-hint-${Math.random().toString(36).slice(2)}`;
  const plot = el(
    'div',
    { className: 'bar-chart-plot', tabIndex: 0 },
    drawing,
    tip,
  );
  plot.setAttribute('role', 'group');
  plot.setAttribute('aria-roledescription', 'chart');
  plot.setAttribute('aria-describedby', hintId);
  const hint = el('p', {
    className: 'visually-hidden',
    id: hintId,
    textContent:
      'Left and Right arrows read each bar; the table below lists them all.',
  });
  const announcer = el('p', { className: 'visually-hidden' });
  announcer.setAttribute('aria-live', 'polite');
  const table = el('table', { className: 'visually-hidden' });
  const legend = el('ul', { className: 'chart-legend' });
  const element = el(
    'div',
    { className: 'bar-chart' },
    plot,
    hint,
    announcer,
    table,
  );
  return { drawing, tip, plot, announcer, table, legend, element };
}

/** Where the chosen bar's day or hour sits among the new columns, if it is still there. */
function sameColumn(
  before: readonly ChartColumn[],
  active: number | undefined,
  after: readonly ChartColumn[],
): number | undefined {
  const chosen = active === undefined ? undefined : before[active];
  const kept = chosen
    ? after.findIndex((column) => column.label === chosen.label)
    : -1;
  return kept >= 0 ? kept : undefined;
}

export function createStackedBars(options: StackedBarsOptions): StackedBars {
  const height = options.height ?? 220;
  let label = options.label;
  let columnHeading = options.columnHeading;
  let data: ChartData = { series: [], columns: [] };
  let places: ColumnPlace[] = [];
  /** The column pointed at or chosen with the keys, if any. */
  let active: number | undefined;

  const { drawing, tip, plot, announcer, table, legend, element } =
    chartElements(height);

  function width(): number {
    return plot.clientWidth > 0 ? plot.clientWidth : FALLBACK_WIDTH;
  }

  function render(): void {
    plot.setAttribute('aria-label', label);
    const fullWidth = width();
    drawing.setAttribute('width', String(fullWidth));
    drawing.setAttribute('viewBox', `0 0 ${fullWidth} ${height}`);
    const box: PlotBox = {
      left: AXIS_WIDTH,
      top: TOP_ROOM,
      width: Math.max(1, fullWidth - AXIS_WIDTH),
      height: height - AXIS_HEIGHT - TOP_ROOM,
    };
    const scale = niceScale(Math.max(0, ...data.columns.map(total)));
    places = layoutColumns(
      data.columns.map((column) => column.values),
      scale,
      box,
    );
    const parts = plotParts({
      data,
      places,
      scale,
      box,
      active,
      height,
      axisFormat: options.axisFormat,
    });
    drawing.replaceChildren(...parts);
    showTip();
  }

  const describe = (column: ChartColumn) =>
    describeColumn(data.series, column, options.format);

  function showTip(): void {
    const column = active === undefined ? undefined : data.columns[active];
    const place = active === undefined ? undefined : places[active];
    if (!column || !place) {
      tip.hidden = true;
      return;
    }
    tip.replaceChildren(...tipParts(column.label, describe(column)));
    tip.hidden = false;
    const centre = place.bandX + place.bandWidth / 2;
    // Beside the bar, on whichever side has room.
    const onLeft = centre > width() / 2;
    tip.classList.toggle('on-left', onLeft);
    tip.style.left = `${Math.round(onLeft ? centre - 12 : centre + 12)}px`;
  }

  function choose(at: number | undefined, announce: boolean): void {
    if (at === active) return;
    active = at;
    render();
    const column = at === undefined ? undefined : data.columns[at];
    if (!announce || !column) return;
    const { lines, total: sum } = describe(column);
    announcer.textContent = [
      column.label,
      ...lines.map(([series, value]) => `${series.label} ${value}`),
      `Total ${sum}`,
    ].join(', ');
  }

  function drawTable(): void {
    table.replaceChildren(
      el('caption', { textContent: label }),
      ...tableParts(data, columnHeading, options.format),
    );
  }

  function drawLegend(): void {
    legend.replaceChildren(...legendItems(data.series));
    legend.hidden = data.series.length < 2;
  }

  plot.addEventListener('pointermove', (event) =>
    choose(columnAt(plot, places, event.clientX), false),
  );
  plot.addEventListener('pointerleave', () => {
    if (document.activeElement !== plot) choose(undefined, false);
  });
  plot.addEventListener('blur', () => choose(undefined, false));
  plot.addEventListener('keydown', (event) => {
    const last = data.columns.length - 1;
    if (last < 0) return;
    const next = keyTargets(active, last);
    if (!(event.key in next)) return;
    // Escape with no bar chosen is for whatever holds the chart.
    if (event.key === 'Escape' && active === undefined) return;
    event.preventDefault();
    choose(next[event.key], true);
  });

  const resize = whenResized(plot, () => {
    if (Number(drawing.getAttribute('width')) !== width()) render();
  });

  return {
    element,
    legend,
    draw(next) {
      active = sameColumn(data.columns, active, next.columns);
      data = next;
      render();
      drawTable();
      drawLegend();
    },
    relabel(nextLabel, nextHeading) {
      label = nextLabel;
      columnHeading = nextHeading;
    },
    dispose() {
      resize?.disconnect();
    },
  };
}

/** A small square in a series' colour, beside its name. */
export function swatch(color: string): HTMLElement {
  const mark = el('span', { className: 'chart-swatch' });
  mark.setAttribute('aria-hidden', 'true');
  mark.style.background = `var(--${color})`;
  return mark;
}
