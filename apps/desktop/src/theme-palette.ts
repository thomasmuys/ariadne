/**
 * The app's colours, generated from three inputs: a base colour that tints
 * the greys, an accent, and a contrast level. Every colour role in both
 * themes comes from here, worked out in OKLCH so light and dark stay in step
 * and any accent stays readable: each text colour is moved in lightness until
 * it meets its contrast floor on the backgrounds it sits on.
 *
 * The build writes the default theme into the windows' theme.css
 * (`themeCss`); the main process paints the same canvas before a window's
 * sheet loads (theme.ts). Pure, so the renderer can share it.
 */
import {
  contrastRatio,
  fromHex,
  type Oklch,
  toHex,
  withAlpha,
} from './oklch.ts';

export interface ThemeInput {
  /** `#rrggbb` whose hue and (small) chroma tint every grey. */
  base: string;
  /** `#rrggbb` for links, focus and the main action. A grey is monochrome. */
  accent: string;
  /** 0 to 100: higher pushes text and borders further from the backgrounds. */
  contrast: number;
}

export type Scheme = 'light' | 'dark';

/**
 * Warm grey neutrals with a monochrome accent: near-black in light,
 * near-white in dark. No green (Thomas, 2026-12-11).
 */
export const DEFAULT_THEME: ThemeInput = {
  base: '#82807d',
  accent: '#82807d',
  contrast: 30,
};

/** Below this chroma an accent counts as grey and follows the text. */
const MONOCHROME = 0.03;
/** Greys never take more tint than this, however colourful the base. */
const MAX_TINT = 0.02;

/** Background lightness per scheme; the order sets the layers. */
const SURFACES = {
  light: {
    chrome: 0.963,
    canvas: 0.978,
    panel: 1,
    surface: 1,
    raised: 1,
    sunken: 0.955,
    selected: 0.928,
  },
  dark: {
    chrome: 0.155,
    canvas: 0.185,
    panel: 0.195,
    surface: 0.205,
    raised: 0.235,
    sunken: 0.17,
    selected: 0.265,
  },
} as const;

type Surface = keyof (typeof SURFACES)['light'];

/** Hues (OKLCH degrees) of the content colours. */
const HUE = {
  red: 27,
  orange: 52,
  amber: 75,
  yellow: 95,
  green: 150,
  teal: 185,
  blue: 250,
  indigo: 278,
  purple: 305,
  pink: 350,
} as const;

/**
 * Moves `start` in lightness, a small step at a time towards `dir` (-1 darker,
 * +1 lighter), until `ok` accepts its hex or lightness runs out. Every pass
 * moves, so it always ends.
 */
function solve(start: Oklch, dir: -1 | 1, ok: (hex: string) => boolean) {
  let colour = start;
  for (let step = 0; step < 200; step += 1) {
    const hex = toHex(colour);
    if (ok(hex)) return hex;
    const l = colour.l + dir * 0.005;
    if (l < 0 || l > 1) return hex;
    colour = { ...colour, l };
  }
  return toHex(colour);
}

const meets =
  (floor: number, backgrounds: readonly string[]) => (hex: string) =>
    backgrounds.every((bg) => contrastRatio(hex, bg) >= floor);

/** What every part of the palette works from, for one scheme. */
interface Ground {
  /** Picks the light or the dark value. */
  pick: (light: number, dark: number) => number;
  /** The contrast level, 0 to 1. */
  t: number;
  /** Text moves away from the backgrounds: darker in light, lighter in dark. */
  away: -1 | 1;
  base: Oklch;
  /** The chroma the greys take from the base. */
  tint: number;
  grey: (l: number, scale?: number) => string;
  bg: Record<Surface, string>;
}

function groundOf(input: ThemeInput, scheme: Scheme): Ground {
  const dark = scheme === 'dark';
  const pick = (light: number, darkValue: number) => (dark ? darkValue : light);
  const t = Math.min(100, Math.max(0, input.contrast)) / 100;
  const away = pick(-1, 1) as -1 | 1;
  const base = fromHex(input.base);
  const tint = Math.min(base.c, MAX_TINT);
  const grey = (l: number, scale = 1) =>
    toHex({ l, c: tint * scale, h: base.h });
  const bg = Object.fromEntries(
    Object.entries(SURFACES[scheme]).map(([role, l]) => [
      role,
      // Higher contrast deepens the selected row a little.
      grey(role === 'selected' ? l + away * 0.03 * t : l, pick(0.8, 0.6)),
    ]),
  ) as Record<Surface, string>;
  return { pick, t, away, base, tint, grey, bg };
}

/** Backgrounds, text, lines, hovers and shadows: the greys. */
function neutralRoles(g: Ground) {
  const { pick, t, away, base, tint, bg } = g;
  const grounds = Object.values(bg);
  const textOn = (floor: number, start: number) =>
    solve({ l: start, c: tint * 0.6, h: base.h }, away, meets(floor, grounds));
  const text = textOn(7 + 5 * t, pick(0.235 - 0.1 * t, 0.935 + 0.05 * t));
  const line = (light: number, dark: number, more: number) =>
    g.grey(pick(light - more * t, dark + more * t), pick(0.8, 0.6));
  const black = '#000000';
  return {
    // Layers, from the dimmest plane up.
    chrome: bg.chrome,
    canvas: bg.canvas,
    panel: bg.panel,
    surface: bg.surface,
    raised: bg.raised,
    sunken: bg.sunken,
    selected: bg.selected,
    text,
    'text-2': textOn(4.5 + 2.5 * t, pick(0.56 - 0.12 * t, 0.7 + 0.1 * t)),
    hairline: line(0.94, 0.24, 0.04),
    'border-soft': line(0.92, 0.26, 0.05),
    border: line(0.895, 0.295, 0.07),
    'field-border': solve(
      { l: pick(0.66, 0.5), c: tint, h: base.h },
      away,
      meets(3 + 1.5 * t, [bg.canvas, bg.surface, bg.chrome, bg.raised]),
    ),
    hover: withAlpha(text, pick(4, 6)),
    'hover-strong': withAlpha(text, pick(6, 9)),
    shadow: away > 0 ? withAlpha(black, 50) : withAlpha(text, 16),
    'shadow-soft': withAlpha(black, pick(9, 40)),
    backdrop: away > 0 ? withAlpha(black, 45) : withAlpha(text, 20),
  };
}

/** The accent keeps its hue and chroma; only its lightness is chosen. */
function accentRoles(g: Ground, accentHex: string) {
  const { pick, t, away, bg } = g;
  const input = fromHex(accentHex);
  const mono = input.c < MONOCHROME;
  const start: Oklch = mono
    ? {
        l: pick(0.28 - 0.08 * t, 0.93 + 0.04 * t),
        c: Math.min(input.c, MAX_TINT),
        h: input.h,
      }
    : {
        l: pick(0.52 - 0.1 * t, 0.78 + 0.08 * t),
        c: Math.min(input.c, 0.2),
        h: input.h,
      };
  // On a light accent, text is the darkest grey; on a dark one, white.
  const onAccentFor = (hex: string) =>
    fromHex(hex).l > 0.62 ? g.grey(0.18, 0.6) : '#ffffff';
  const floor = 4.5 + 2 * t;
  const readable = meets(floor, [
    bg.canvas,
    bg.surface,
    bg.selected,
    bg.chrome,
  ]);
  const accent = solve(
    start,
    away,
    (hex) => readable(hex) && contrastRatio(hex, onAccentFor(hex)) >= floor,
  );
  // Clear of the 4 to 6 % hover, so a selected cell reads as selected.
  const alpha = mono ? pick(10, 14) : pick(12, 16);
  return {
    accent,
    'on-accent': onAccentFor(accent),
    'cell-selected': withAlpha(accent, alpha),
  };
}

/** Coloured text, marks and tinted backgrounds in a hue. */
function inks(g: Ground) {
  const { pick, t, away, bg } = g;
  const onPage = [bg.canvas, bg.surface, bg.raised];
  /** A tinted background for chips, callouts and highlights. */
  const wash = (h: number, c = 0.035, light = 0.95, dark = 0.28) =>
    toHex({ l: pick(light, dark), c: pick(c, c * 1.2), h });
  /** Text in a hue, readable on everything in `on`. */
  const ink = (h: number, c: number, on: readonly string[] = onPage) =>
    solve(
      { l: pick(0.5 - 0.1 * t, 0.8 + 0.08 * t), c, h },
      away,
      meets(4.5 + 2 * t, on),
    );
  /** A dot or icon: 3:1 is enough next to its words, so it stays bright. */
  const mark = (h: number, c: number) =>
    solve({ l: pick(0.7, 0.78), c, h }, away, meets(3 + t, onPage));
  /** Text on its own tinted background, named `name` and `name-bg`. */
  const pair = (name: string, h: number, c: number, washC: number) => {
    const back = wash(h, washC);
    return {
      [name]: ink(h, c, [back, bg.surface, bg.canvas]),
      [`${name}-bg`]: back,
    };
  };
  return { wash, ink, mark, pair };
}

/** Danger, the task states, priorities, epics and the kinds of change. */
function statusRoles(g: Ground) {
  const { pick, away, bg } = g;
  const { wash, ink, mark, pair } = inks(g);
  const dangerBg = wash(HUE.red, 0.03);
  return {
    danger: ink(HUE.red, 0.17, [dangerBg, bg.canvas, bg.surface, bg.raised]),
    'danger-bg': dangerBg,
    'danger-strong': solve(
      { l: pick(0.4, 0.88), c: 0.15, h: HUE.red },
      away,
      meets(7, [dangerBg]),
    ),
    // Small marks: the host's dot and the three task states.
    'status-ok': mark(HUE.green, 0.15),
    'status-pending': mark(HUE.amber, 0.15),
    'status-off': g.grey(pick(0.68, 0.6)),
    'status-todo': g.grey(pick(0.64, 0.62)),
    'status-doing': mark(HUE.amber, 0.16),
    'status-done': mark(HUE.indigo, 0.17),
    'priority-medium': ink(HUE.yellow, 0.12),
    'priority-high': ink(HUE.orange, 0.15),
    ...pair('epic', HUE.purple, 0.15, 0.04),
    // What's new: the kinds of change. Green stays in this small chip only.
    ...pair('kind-new', HUE.indigo, 0.15, 0.04),
    ...pair('kind-improved', HUE.blue, 0.13, 0.035),
    ...pair('kind-fixed', HUE.green, 0.12, 0.04),
  };
}

/**
 * Charts (the Usage view): `chart-1` to `chart-6` mark series in this
 * order, never cycled. Picked with a colour-blindness check: neighbours in
 * a stacked bar stay apart for protan and deutan eyes, every one is at
 * least 3:1 on the page, and none is green. `chart-grey-1` to
 * `chart-grey-4` split one bar into parts, darkest first in light, with
 * their words and numbers always beside them.
 */
const CHART_SERIES: readonly (readonly [number, number, number, number])[] = [
  // Hue, chroma, lightness in light, lightness in dark.
  [HUE.orange - 7, 0.17, 0.64, 0.69],
  [265, 0.12, 0.45, 0.52],
  [235, 0.14, 0.64, 0.69],
  [HUE.purple - 5, 0.2, 0.52, 0.6],
  [355, 0.18, 0.64, 0.69],
  [HUE.amber, 0.14, 0.66, 0.69],
];

function chartRoles(g: Ground) {
  const { pick, away, bg } = g;
  const onPage = [bg.canvas, bg.surface, bg.panel, bg.raised];
  const series = CHART_SERIES.map(([h, c, light, dark], at) => [
    `chart-${at + 1}`,
    solve({ l: pick(light, dark), c, h }, away, meets(3, onPage)),
  ]);
  return {
    ...(Object.fromEntries(series) as Record<string, string>),
    'chart-grey-1': g.grey(pick(0.3, 0.9)),
    'chart-grey-2': g.grey(pick(0.5, 0.7)),
    'chart-grey-3': g.grey(pick(0.65, 0.55)),
    'chart-grey-4': g.grey(pick(0.82, 0.38)),
  };
}

/** Colours inside documents: highlights, code, callouts and labels. */
function contentRoles(g: Ground, text2: string) {
  const { pick, t, away, base, tint, bg } = g;
  const { wash, ink } = inks(g);
  const callout = (name: string, h: number, c = 0.12) => {
    const back = wash(h, 0.025, 0.965, 0.25);
    return {
      [`callout-${name}`]: ink(h, c, [back, bg.surface]),
      [`callout-${name}-bg`]: back,
    };
  };
  const label = (name: string, h: number) => {
    const back = wash(h, 0.045, 0.93, 0.3);
    return {
      [`label-${name}-fg`]: ink(h, 0.1, [back]),
      [`label-${name}-bg`]: back,
    };
  };
  const labelBg = g.grey(pick(0.93, 0.3), pick(0.8, 0.6));
  return {
    // Comments, the toolbar's highlight and find in page: text sits on them.
    highlight: wash(HUE.yellow, 0.07, 0.95, 0.29),
    'highlight-strong': wash(HUE.yellow, 0.11, 0.9, 0.35),
    'highlight-border': wash(HUE.yellow, 0.12, 0.8, 0.62),
    'text-highlight': wash(HUE.pink, 0.05, 0.92, 0.3),
    'find-match': wash(HUE.blue, 0.05, 0.91, 0.32),
    'find-match-active': wash(HUE.orange, 0.12, 0.84, 0.42),
    'code-comment': text2,
    'code-keyword': ink(HUE.purple, 0.16),
    'code-string': ink(HUE.green, 0.12),
    'code-number': ink(HUE.orange, 0.13),
    'code-title': ink(HUE.blue, 0.12),
    'code-attr': ink(HUE.amber, 0.12),
    ...callout('note', HUE.blue),
    ...callout('tip', HUE.green),
    ...callout('important', HUE.purple),
    ...callout('warning', HUE.amber),
    ...callout('caution', HUE.red, 0.15),
    'label-fg': solve(
      { l: pick(0.3, 0.9), c: tint * 0.6, h: base.h },
      away,
      meets(4.5 + 2 * t, [labelBg]),
    ),
    'label-bg': labelBg,
    ...label('red', HUE.red),
    ...label('orange', HUE.orange),
    ...label('yellow', HUE.yellow),
    ...label('green', HUE.green),
    ...label('teal', HUE.teal),
    ...label('blue', HUE.blue),
    ...label('purple', HUE.purple),
    ...label('pink', HUE.pink),
  };
}

/** Every colour role of one scheme, as CSS custom property names and values. */
export function themeColours(
  input: ThemeInput,
  scheme: Scheme,
): Record<string, string> {
  const ground = groundOf(input, scheme);
  const neutrals = neutralRoles(ground);
  return {
    ...neutrals,
    ...accentRoles(ground, input.accent),
    ...statusRoles(ground),
    ...chartRoles(ground),
    ...contentRoles(ground, neutrals['text-2']),
  };
}

function block(colours: Record<string, string>, indent: string): string {
  return Object.entries(colours)
    .map(([name, value]) => `${indent}--${name}: ${value};`)
    .join('\n');
}

/** Both schemes as CSS: light on `:root`, dark under the dark media query. */
export function themeCss(input: ThemeInput): string {
  return [
    '/* Generated by theme-palette.ts from base, accent and contrast. */',
    ':root {',
    '  color-scheme: light;',
    block(themeColours(input, 'light'), '  '),
    '}',
    '',
    '@media (prefers-color-scheme: dark) {',
    '  :root {',
    '    color-scheme: dark;',
    block(themeColours(input, 'dark'), '    '),
    '  }',
    '}',
    '',
  ].join('\n');
}
