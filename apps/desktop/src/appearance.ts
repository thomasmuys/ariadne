import { DEFAULT_THEME, type ThemeInput } from './theme-palette.ts';

/**
 * The accent and contrast chosen in Settings › Appearance, turned into the
 * generator's inputs. Pure, so the main process and every window share it.
 */

/**
 * The accents Settings offers, as the generator's input colour. Monochrome
 * follows the text; no green (Thomas, 2026-12-11).
 */
export const ACCENTS = {
  monochrome: DEFAULT_THEME.accent,
  indigo: '#5e6ad2',
  blue: '#2f7cf6',
  violet: '#8e4ec6',
  orange: '#ef6c1a',
  rose: '#e2366f',
} as const;
export type Accent = keyof typeof ACCENTS;
export const ACCENT_IDS = Object.keys(ACCENTS) as Accent[];

/** Standard is the default level; High pushes text and lines furthest. */
export const CONTRASTS = {
  standard: DEFAULT_THEME.contrast,
  high: 100,
} as const;
export type Contrast = keyof typeof CONTRASTS;
export const CONTRAST_IDS = Object.keys(CONTRASTS) as Contrast[];

export interface Appearance {
  accent: Accent;
  contrast: Contrast;
}

export const DEFAULT_APPEARANCE: Appearance = {
  accent: 'monochrome',
  contrast: 'standard',
};

export function isAccent(value: unknown): value is Accent {
  return typeof value === 'string' && Object.hasOwn(ACCENTS, value);
}

export function isContrast(value: unknown): value is Contrast {
  return typeof value === 'string' && Object.hasOwn(CONTRASTS, value);
}

/**
 * Reads an appearance field by field: an unknown or missing value (from a
 * damaged file or a newer build) falls back to its default alone.
 */
export function readAppearance(value: unknown): Appearance {
  const { accent, contrast } =
    typeof value === 'object' && value !== null
      ? (value as { accent?: unknown; contrast?: unknown })
      : {};
  return {
    accent: isAccent(accent) ? accent : DEFAULT_APPEARANCE.accent,
    contrast: isContrast(contrast) ? contrast : DEFAULT_APPEARANCE.contrast,
  };
}

export function isAppearance(value: unknown): value is Appearance {
  if (typeof value !== 'object' || value === null) return false;
  const { accent, contrast } = value as Partial<Record<string, unknown>>;
  return isAccent(accent) && isContrast(contrast);
}

export function isDefaultAppearance(appearance: Appearance): boolean {
  return (
    appearance.accent === DEFAULT_APPEARANCE.accent &&
    appearance.contrast === DEFAULT_APPEARANCE.contrast
  );
}

/** The generator's inputs for an appearance: the base stays the default. */
export function themeInputOf(appearance: Appearance): ThemeInput {
  return {
    base: DEFAULT_THEME.base,
    accent: ACCENTS[appearance.accent],
    contrast: CONTRASTS[appearance.contrast],
  };
}
