/**
 * Colour maths for the theme generator (theme-palette.ts): OKLCH, the
 * perceptual space CSS also speaks, to and from sRGB hex, and the WCAG
 * contrast ratio between two colours. Pure, so the renderer can share it.
 */

/** A colour in OKLCH: lightness 0 to 1, chroma from 0, hue in degrees. */
export interface Oklch {
  l: number;
  c: number;
  h: number;
}

type Rgb = [number, number, number];

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

function toLinear(channel: number): number {
  return channel <= 0.04045
    ? channel / 12.92
    : ((channel + 0.055) / 1.055) ** 2.4;
}

function fromLinear(channel: number): number {
  return channel <= 0.0031308
    ? channel * 12.92
    : 1.055 * channel ** (1 / 2.4) - 0.055;
}

/** Linear sRGB of an OKLCH colour, possibly outside 0 to 1 (out of gamut). */
function linearRgb({ l, c, h }: Oklch): Rgb {
  const a = c * Math.cos((h * Math.PI) / 180);
  const b = c * Math.sin((h * Math.PI) / 180);
  const l_ = (l + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m_ = (l - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s_ = (l - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l_ - 3.3077115913 * m_ + 0.2309699292 * s_,
    -1.2684380046 * l_ + 2.6097574011 * m_ - 0.3413193965 * s_,
    -0.0041960863 * l_ - 0.7034186147 * m_ + 1.707614701 * s_,
  ];
}

const inGamut = (rgb: Rgb) => rgb.every((x) => x >= -1e-4 && x <= 1 + 1e-4);

/**
 * The colour, or the nearest one sRGB can show at the same lightness and
 * hue: chroma is lowered until it fits, as CSS gamut mapping does.
 */
export function toGamut(colour: Oklch): Oklch {
  const l = clamp01(colour.l);
  if (inGamut(linearRgb({ ...colour, l }))) return { ...colour, l };
  let low = 0;
  let high = colour.c;
  // 20 halvings take any chroma under 0.4 to well below one hex step.
  for (let step = 0; step < 20; step += 1) {
    const mid = (low + high) / 2;
    if (inGamut(linearRgb({ l, c: mid, h: colour.h }))) low = mid;
    else high = mid;
  }
  return { l, c: low, h: colour.h };
}

/** Lower-case `#rrggbb` for a colour, mapped into sRGB first. */
export function toHex(colour: Oklch): string {
  return `#${linearRgb(toGamut(colour))
    .map((x) =>
      Math.round(clamp01(fromLinear(clamp01(x))) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
}

const HEX = /^#([0-9a-f]{6})$/i;

function rgbOf(hex: string): Rgb {
  const digits = HEX.exec(hex)?.[1];
  if (!digits) throw new Error(`Not a #rrggbb colour: ${hex}`);
  return [0, 2, 4].map(
    (i) => Number.parseInt(digits.slice(i, i + 2), 16) / 255,
  ) as Rgb;
}

/** A `#rrggbb` colour in OKLCH. Greys get hue 0. */
export function fromHex(hex: string): Oklch {
  const [r, g, b] = rgbOf(hex).map(toLinear) as Rgb;
  const l_ = Math.cbrt(0.4122214708 * r + 0.5363870609 * g + 0.0514459929 * b);
  const m_ = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s_ = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const l = 0.2104542553 * l_ + 0.793617785 * m_ - 0.0040720468 * s_;
  const a = 1.9779984951 * l_ - 2.428592205 * m_ + 0.4505937099 * s_;
  const bb = 0.0259040371 * l_ + 0.7827717662 * m_ - 0.808675766 * s_;
  const c = Math.hypot(a, bb);
  const h = c < 1e-4 ? 0 : ((Math.atan2(bb, a) * 180) / Math.PI + 360) % 360;
  return { l, c, h };
}

/** `rgb(r g b / n%)`: a hex colour see-through, for hovers and shadows. */
export function withAlpha(hex: string, percent: number): string {
  const [r, g, b] = rgbOf(hex).map((x) => Math.round(x * 255));
  return `rgb(${r} ${g} ${b} / ${percent}%)`;
}

function luminance(hex: string): number {
  const [r, g, b] = rgbOf(hex).map(toLinear) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The WCAG 2 contrast ratio of two `#rrggbb` colours, 1 to 21. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [
    number,
    number,
  ];
  return (hi + 0.05) / (lo + 0.05);
}
