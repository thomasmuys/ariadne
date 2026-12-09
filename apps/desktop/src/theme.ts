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
 * flash in the dark theme. Keep in step with `--canvas` and `--surface` in
 * renderer/theme.css.
 */
const BACKGROUNDS = {
  /** The main window: its sidebar shows the canvas. */
  main: { light: '#f7f7f2', dark: '#151916' },
  /** Quick capture: one surface. */
  capture: { light: '#ffffff', dark: '#1c211d' },
} as const;

export function windowBackground(
  kind: keyof typeof BACKGROUNDS,
  dark: boolean,
): string {
  return BACKGROUNDS[kind][dark ? 'dark' : 'light'];
}
