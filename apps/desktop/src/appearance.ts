import { FontFamily, TextSize, type DisplaySettings } from '@ariadne/contracts';
import { DEFAULT_THEME, type ThemeInput } from './theme-palette.ts';

/**
 * The accent, contrast and page font chosen in Settings › Appearance; the
 * first two turned into the generator's inputs. Pure, so the main process
 * and every window share it.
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
} as const satisfies Record<DisplaySettings['accent'], string>;
export type Accent = keyof typeof ACCENTS;
export const ACCENT_IDS = Object.keys(ACCENTS) as Accent[];

/** Standard is the default level; High pushes text and lines furthest. */
const CONTRASTS = {
  standard: DEFAULT_THEME.contrast,
  high: 100,
} as const satisfies Record<DisplaySettings['contrast'], number>;
export type Contrast = keyof typeof CONTRASTS;
export const CONTRAST_IDS = Object.keys(CONTRASTS) as Contrast[];

/**
 * The font of what you write: a page's title and text and a task's
 * description. Sans is Inter, like the interface, and the default (Thomas,
 * 2026-12-12); Serif is Georgia, Mono the system's code font, and Installed
 * any font on the computer, named by `pageFamily`.
 */
export const PAGE_FONT_IDS = ['sans', 'serif', 'mono', 'installed'] as const;
export type PageFont = (typeof PAGE_FONT_IDS)[number];

export interface Appearance {
  textSize?: DisplaySettings['textSize'];
  accent: Accent;
  contrast: Contrast;
  pageFont: PageFont;
  /** The installed font's family, when `pageFont` is `installed`, else ''. */
  pageFamily: string;
}

export const DEFAULT_APPEARANCE: Appearance = {
  accent: 'monochrome',
  contrast: 'standard',
  pageFont: 'sans',
  pageFamily: '',
};

/**
 * A font family name safe to put in a CSS string: what the system lists
 * (letters in any script, digits, spaces and a little punctuation), never a
 * quote, backslash, semicolon or brace, and at most 100 characters.
 */
export function isFamilyName(value: unknown): value is string {
  return FontFamily.safeParse(value).success;
}

function isAccent(value: unknown): value is Accent {
  return typeof value === 'string' && Object.hasOwn(ACCENTS, value);
}

function isContrast(value: unknown): value is Contrast {
  return typeof value === 'string' && Object.hasOwn(CONTRASTS, value);
}

function isPageFont(value: unknown): value is PageFont {
  return PAGE_FONT_IDS.some((id) => id === value);
}

/**
 * Reads an appearance field by field: an unknown or missing value (from a
 * damaged file or a newer build) falls back to its default alone.
 */
export function readAppearance(value: unknown): Appearance {
  const { accent, contrast, pageFont, pageFamily, textSize } =
    typeof value === 'object' && value !== null
      ? (value as Partial<Record<string, unknown>>)
      : {};
  return {
    ...(textSize === 'large' || textSize === 'small' ? { textSize } : {}),
    accent: isAccent(accent) ? accent : DEFAULT_APPEARANCE.accent,
    contrast: isContrast(contrast) ? contrast : DEFAULT_APPEARANCE.contrast,
    ...readPageFont(pageFont, pageFamily),
  };
}

/** An installed font without a usable name falls back to the default. */
function readPageFont(
  font: unknown,
  family: unknown,
): Pick<Appearance, 'pageFont' | 'pageFamily'> {
  if (font === 'installed')
    return isFamilyName(family)
      ? { pageFont: font, pageFamily: family }
      : { pageFont: DEFAULT_APPEARANCE.pageFont, pageFamily: '' };
  return {
    pageFont: isPageFont(font) ? font : DEFAULT_APPEARANCE.pageFont,
    pageFamily: '',
  };
}

export function isAppearance(value: unknown): value is Appearance {
  if (typeof value !== 'object' || value === null) return false;
  const { accent, contrast, pageFont, pageFamily, textSize } = value as Partial<
    Record<string, unknown>
  >;
  return (
    (textSize === undefined || TextSize.safeParse(textSize).success) &&
    isAccent(accent) &&
    isContrast(contrast) &&
    isPageFont(pageFont) &&
    (pageFont === 'installed' ? isFamilyName(pageFamily) : pageFamily === '')
  );
}

/** Whether the colours are theme.css's own, so no generated sheet is needed. */
export function hasDefaultColours(appearance: Appearance): boolean {
  return (
    appearance.accent === DEFAULT_APPEARANCE.accent &&
    appearance.contrast === DEFAULT_APPEARANCE.contrast
  );
}

export function sameAppearance(a: Appearance, b: Appearance): boolean {
  return (
    (a.textSize ?? 'standard') === (b.textSize ?? 'standard') &&
    a.accent === b.accent &&
    a.contrast === b.contrast &&
    a.pageFont === b.pageFont &&
    a.pageFamily === b.pageFamily
  );
}

/** The generator's inputs for an appearance: the base stays the default. */
export function themeInputOf(
  appearance: Pick<Appearance, 'accent' | 'contrast'>,
): ThemeInput {
  return {
    base: DEFAULT_THEME.base,
    accent: ACCENTS[appearance.accent],
    contrast: CONTRASTS[appearance.contrast],
  };
}
