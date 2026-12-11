import { DEFAULT_THEME, themeColours } from './theme-palette.ts';

/** The user's colour theme: Follow system, Light or Dark. */
export const THEME_SOURCES = ['system', 'light', 'dark'] as const;
export type ThemeSource = (typeof THEME_SOURCES)[number];

export function isThemeSource(value: unknown): value is ThemeSource {
  return (
    typeof value === 'string' &&
    (THEME_SOURCES as readonly string[]).includes(value)
  );
}

/**
 * What a window paints before its stylesheet loads, so there is no white
 * flash in the dark theme: the same colour roles theme.css gets.
 */
const BACKGROUNDS = {
  /** The main window: its sidebar shows the canvas. */
  main: 'canvas',
  /** Quick capture: one surface. */
  capture: 'surface',
} as const;

export function windowBackground(
  kind: keyof typeof BACKGROUNDS,
  dark: boolean,
): string {
  const colour = themeColours(DEFAULT_THEME, dark ? 'dark' : 'light')[
    BACKGROUNDS[kind]
  ];
  if (!colour) throw new Error(`No ${BACKGROUNDS[kind]} colour`);
  return colour;
}
