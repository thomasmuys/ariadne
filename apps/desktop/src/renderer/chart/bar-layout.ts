/*
 * Where a stacked bar chart's marks go, worked out apart from the DOM:
 * the scale with round steps, each column's place and its segments, and
 * which columns get a label under them.
 */

/** A scale from zero: its top, and the values a gridline marks. */
export interface Scale {
  max: number;
  ticks: number[];
}

/**
 * A scale from zero past `max` in round steps (1, 2, 2.5 or 5 times a
 * power of ten), with about `count` steps. Nothing to show still gets a
 * scale of 0 to 1.
 */
export function niceScale(max: number, count = 3): Scale {
  if (!(max > 0) || !Number.isFinite(max)) return { max: 1, ticks: [0, 1] };
  const rough = max / count;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step =
    [1, 2, 2.5, 5, 10]
      .map((each) => each * power)
      .find((each) => each >= rough) ?? 10 * power;
  const steps = Math.ceil(max / step - 1e-9);
  const ticks = Array.from({ length: steps + 1 }, (_, at) =>
    // Round away float noise such as 0.30000000000000004.
    Number((at * step).toPrecision(12)),
  );
  return { max: ticks.at(-1) ?? step, ticks };
}

/** The box the plot sits in, in pixels, inside the chart's own. */
export interface PlotBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

/** One part of a stacked bar. */
interface SegmentPlace {
  series: number;
  y: number;
  height: number;
  /** The top part of its bar, whose top corners are round. */
  top: boolean;
}

export interface ColumnPlace {
  /** Where the column's band starts and how wide it is: its hover target. */
  bandX: number;
  bandWidth: number;
  /** The bar inside the band. */
  barX: number;
  barWidth: number;
  segments: SegmentPlace[];
  /** Whether the axis names this column. */
  labelled: boolean;
}

/** Most pixels a bar is wide, however few the columns. */
const MAX_BAR = 28;
/** The surface left between two parts of a bar, so each reads on its own. */
const SEGMENT_GAP = 2;
/** About how many columns the axis names. */
const AXIS_LABELS = 6;

/**
 * Each column's band and stacked bar, series in order from the bottom.
 * Parts are kept apart by a 2 px gap; one too thin to show is left out.
 */
export function layoutColumns(
  columns: readonly (readonly number[])[],
  scale: Scale,
  box: PlotBox,
): ColumnPlace[] {
  const band = columns.length > 0 ? box.width / columns.length : box.width;
  const barWidth = Math.max(1, Math.min(MAX_BAR, band * 0.7, band - 2));
  const every = Math.max(1, Math.ceil(columns.length / AXIS_LABELS));
  const base = box.top + box.height;
  const toY = (value: number) => base - (value / scale.max) * box.height;
  return columns.map((values, at) => {
    const bandX = box.left + at * band;
    const segments: SegmentPlace[] = [];
    let sum = 0;
    for (const [series, value] of values.entries()) {
      if (!(value > 0)) continue;
      const bottom = toY(sum) - (segments.length > 0 ? SEGMENT_GAP : 0);
      sum += value;
      const top = toY(sum);
      if (bottom - top >= 0.5)
        segments.push({ series, y: top, height: bottom - top, top: false });
    }
    const last = segments.at(-1);
    if (last) last.top = true;
    return {
      bandX,
      bandWidth: band,
      barX: bandX + (band - barWidth) / 2,
      barWidth,
      segments,
      // From the newest back, so the latest column is always named.
      labelled: (columns.length - 1 - at) % every === 0,
    };
  });
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * A rectangle's outline with its top corners rounded by up to `radius`,
 * as an SVG path.
 */
export function roundedTop(
  { x, y, width, height }: Rect,
  radius: number,
): string {
  const r = Math.max(0, Math.min(radius, width / 2, height));
  const n = (value: number) => Number(value.toFixed(2));
  return [
    `M${n(x)} ${n(y + height)}`,
    `V${n(y + r)}`,
    `Q${n(x)} ${n(y)} ${n(x + r)} ${n(y)}`,
    `H${n(x + width - r)}`,
    `Q${n(x + width)} ${n(y)} ${n(x + width)} ${n(y + r)}`,
    `V${n(y + height)}`,
    'Z',
  ].join(' ');
}
