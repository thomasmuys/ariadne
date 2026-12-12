/**
 * The gallery's charts: stacked bars with their legend, and share bars,
 * drawn by the chart module the Usage view uses, with made-up numbers.
 */
import { shareBar } from '../chart/share-bar.ts';
import { createStackedBars } from '../chart/stacked-bars.ts';
import { el } from '../dom.ts';
import { type GallerySection, specimen, specimenRow } from './specimen.ts';

const SERIES = [
  'Claude Code',
  'Codex',
  'Gemini CLI',
  'Antigravity',
  'Copilot CLI',
  'Local model',
];

/** Two weeks of made-up daily values for each series. */
function columns(series: number) {
  return Array.from({ length: 14 }, (_, day) => ({
    label: `Day ${day + 1}`,
    tick: `${day + 1}`,
    values: Array.from(
      { length: series },
      (_, at) => ((day * 7 + at * 13) % 11) * (series - at) * 4,
    ),
  }));
}

function bars(series: number): HTMLElement {
  const chart = createStackedBars({
    label: `${series} series over two weeks`,
    columnHeading: 'Day',
    format: (value) => `$${value.toFixed(2)}`,
    axisFormat: (value) => `$${value}`,
    height: 180,
  });
  chart.draw({
    series: SERIES.slice(0, series).map((label, at) => ({
      label,
      color: `chart-${at + 1}`,
    })),
    columns: columns(series),
  });
  return el('div', { className: 'gallery-chart' }, chart.legend, chart.element);
}

function chartRows(): HTMLElement[] {
  return [
    specimenRow(
      'Stacked bars',
      specimen('Every series colour, in order', bars(6)),
      specimen('Two series; point at a bar or use the arrows', bars(2)),
    ),
    specimenRow(
      'Share bars',
      specimen(
        'A share of the whole',
        shareBar([{ value: 0.41, color: 'chart-1' }], 1),
      ),
      specimen(
        'Parts of one whole',
        shareBar([
          { value: 131, color: 'chart-grey-2' },
          { value: 4520, color: 'chart-grey-4' },
          { value: 142, color: 'chart-grey-3' },
          { value: 38, color: 'chart-grey-1' },
        ]),
      ),
    ),
  ];
}

export const CHART_SECTIONS: readonly GallerySection[] = [
  { id: 'gallery-charts', title: 'Charts', draw: chartRows },
];
