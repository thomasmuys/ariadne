import { ThemeSource as ThemeChoice } from '@ariadne/contracts';
import {
  DEFAULT_THEME,
  type ThemeInput,
  themeColours,
} from './theme-palette.ts';

/** The user's colour theme: Follow system, Light or Dark. */
export const THEME_SOURCES = ThemeChoice.options;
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
  /** The main window: its title bar, rail and sidebar show the chrome. */
  main: 'chrome',
  /** Quick capture: one surface. */
  capture: 'surface',
} as const;

export function windowBackground(
  kind: keyof typeof BACKGROUNDS,
  dark: boolean,
  input: ThemeInput = DEFAULT_THEME,
): string {
  const colour = themeColours(input, dark ? 'dark' : 'light')[
    BACKGROUNDS[kind]
  ];
  if (!colour) throw new Error(`No ${BACKGROUNDS[kind]} colour`);
  return colour;
}

/**
 * The raised view's corner radius in px; theme.css's `--radius-lg`. A web
 * tab's page is drawn over the window, so its view takes the same corners
 * where it meets the view's.
 */
export const PANEL_RADIUS = 10;

/** The slim title bar's height in px; theme.css's `--title-bar-height`. */
const TITLE_BAR_HEIGHT = 36;

/**
 * The window buttons Windows and Linux draw over the title bar (minimise,
 * maximise, close): on the chrome plane, with glyphs in the secondary text
 * colour, as tall as the bar.
 */
export function titleBarOverlay(
  dark: boolean,
  input: ThemeInput = DEFAULT_THEME,
): {
  color: string;
  symbolColor: string;
  height: number;
} {
  const colours = themeColours(input, dark ? 'dark' : 'light');
  const color = colours.chrome;
  const symbolColor = colours['text-2'];
  if (!color || !symbolColor) throw new Error('No title bar colours');
  return { color, symbolColor, height: TITLE_BAR_HEIGHT };
}
