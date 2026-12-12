// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { createStackedBars, type ChartData } from './stacked-bars.ts';

const DATA: ChartData = {
  series: [
    { label: 'Claude Code', color: 'chart-1' },
    { label: 'Codex', color: 'chart-2' },
  ],
  columns: [
    { label: 'Wed 10 Dec', tick: '10 Dec', values: [100, 50] },
    { label: 'Thu 11 Dec', tick: '11 Dec', values: [0, 20] },
  ],
};

function chart() {
  const bars = createStackedBars({
    label: 'Daily cost at API prices',
    columnHeading: 'Day',
    format: (value) => `$${value}`,
    axisFormat: (value) => `$${value}`,
  });
  document.body.append(bars.element, bars.legend);
  bars.draw(DATA);
  const plot = bars.element.querySelector<HTMLElement>('.bar-chart-plot');
  const key = (name: string) =>
    plot?.dispatchEvent(new KeyboardEvent('keydown', { key: name }));
  return { bars, plot, key };
}

afterEach(() => document.body.replaceChildren());

describe('stacked bars', () => {
  it('draws a part per value, coloured by its series, the top one rounded', () => {
    const { bars } = chart();
    const svg = bars.element.querySelector('svg');
    expect(svg?.getAttribute('aria-hidden')).toBe('true');
    const marks = [...(svg?.querySelectorAll('rect, path') ?? [])].map(
      (mark) => [mark.tagName.toLowerCase(), (mark as SVGElement).style.fill],
    );
    expect(marks).toEqual([
      ['rect', 'var(--chart-1)'],
      ['path', 'var(--chart-2)'],
      ['path', 'var(--chart-2)'],
    ]);
    expect(
      [...(svg?.querySelectorAll('text') ?? [])].map(
        (text) => text.textContent,
      ),
    ).toEqual(['$0', '$50', '$100', '$150', '10 Dec', '11 Dec']);
  });

  it('lists every value in a table for screen readers', () => {
    const { bars } = chart();
    const rows = [...bars.element.querySelectorAll('table tr')].map((row) =>
      [...row.children].map((cell) => cell.textContent),
    );
    expect(bars.element.querySelector('caption')?.textContent).toBe(
      'Daily cost at API prices',
    );
    expect(rows).toEqual([
      ['Day', 'Claude Code', 'Codex', 'Total'],
      ['Wed 10 Dec', '$100', '$50', '$150'],
      ['Thu 11 Dec', '$0', '$20', '$20'],
    ]);
  });

  it('reads each bar with the arrow keys, and lets go with Escape', () => {
    const { bars, plot, key } = chart();
    const tip = bars.element.querySelector<HTMLElement>('.bar-chart-tip');
    const announced = () =>
      bars.element.querySelector('[aria-live]')?.textContent;
    key('ArrowLeft');
    expect(announced()).toBe('Thu 11 Dec, Codex $20, Total $20');
    expect(tip?.hidden).toBe(false);
    key('ArrowLeft');
    expect(announced()).toBe(
      'Wed 10 Dec, Claude Code $100, Codex $50, Total $150',
    );
    expect(tip?.textContent).toContain('Wed 10 Dec');
    expect(plot?.querySelector('.bar-chart-active')).not.toBeNull();
    key('Escape');
    expect(tip?.hidden).toBe(true);
  });

  it('keeps the bar chosen when new values arrive', () => {
    const { bars, key } = chart();
    key('Home');
    bars.draw({
      ...DATA,
      columns: [
        { label: 'Wed 10 Dec', tick: '10 Dec', values: [120, 50] },
        ...DATA.columns.slice(1),
      ],
    });
    const tip = bars.element.querySelector<HTMLElement>('.bar-chart-tip');
    expect(tip?.hidden).toBe(false);
    expect(tip?.textContent).toContain('$170');
  });

  it('keeps the same day chosen when the days move on', () => {
    const { bars, key } = chart();
    key('Home');
    bars.draw({
      ...DATA,
      columns: [
        ...DATA.columns.slice(1),
        { label: 'Fri 12 Dec', tick: '12 Dec', values: [5, 0] },
        { label: 'Wed 10 Dec', tick: '10 Dec', values: [1, 1] },
      ],
    });
    const tip = bars.element.querySelector<HTMLElement>('.bar-chart-tip');
    expect(tip?.textContent).toContain('Wed 10 Dec');
    bars.draw({ ...DATA, columns: DATA.columns.slice(1) });
    expect(tip?.hidden).toBe(true);
  });

  it('lets Escape through when no bar is chosen', () => {
    const { plot } = chart();
    const escape = new KeyboardEvent('keydown', {
      key: 'Escape',
      cancelable: true,
    });
    plot?.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBe(false);
  });

  it('names the series in a legend, but not a lone one', () => {
    const { bars } = chart();
    expect(
      [...bars.legend.querySelectorAll('li')].map((item) => item.textContent),
    ).toEqual(['Claude Code', 'Codex']);
    bars.draw({ series: DATA.series.slice(0, 1), columns: [] });
    expect(bars.legend.hidden).toBe(true);
  });
});
