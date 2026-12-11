import { describe, expect, it } from 'vitest';
import {
  ACCENT_IDS,
  ACCENTS,
  DEFAULT_APPEARANCE,
  isAppearance,
  isDefaultAppearance,
  readAppearance,
  themeInputOf,
} from './appearance.ts';
import { fromHex } from './oklch.ts';
import { DEFAULT_THEME, themeColours } from './theme-palette.ts';

describe('readAppearance', () => {
  it('reads a saved appearance', () => {
    expect(readAppearance({ accent: 'indigo', contrast: 'high' })).toEqual({
      accent: 'indigo',
      contrast: 'high',
    });
  });

  it('falls back field by field for anything unknown or missing', () => {
    expect(readAppearance({ accent: 'green', contrast: 'high' })).toEqual({
      accent: 'monochrome',
      contrast: 'high',
    });
    expect(readAppearance({ accent: 'rose' })).toEqual({
      accent: 'rose',
      contrast: 'standard',
    });
    for (const value of [undefined, null, 'indigo', 3, [], {}]) {
      expect(readAppearance(value)).toEqual(DEFAULT_APPEARANCE);
    }
    // Names of the object's own prototype are not accents.
    expect(readAppearance({ accent: 'toString' }).accent).toBe('monochrome');
  });
});

describe('isAppearance', () => {
  it('accepts only a known accent with a known contrast', () => {
    expect(isAppearance({ accent: 'blue', contrast: 'standard' })).toBe(true);
    expect(isAppearance({ accent: 'blue' })).toBe(false);
    expect(isAppearance({ accent: 'teal', contrast: 'high' })).toBe(false);
    expect(isAppearance({ accent: 'blue', contrast: 50 })).toBe(false);
    expect(isAppearance(null)).toBe(false);
  });
});

describe('themeInputOf', () => {
  it('gives the default theme for the default appearance', () => {
    expect(isDefaultAppearance(DEFAULT_APPEARANCE)).toBe(true);
    expect(themeInputOf(DEFAULT_APPEARANCE)).toEqual(DEFAULT_THEME);
  });

  it('keeps the base and takes the accent and contrast level', () => {
    expect(themeInputOf({ accent: 'violet', contrast: 'high' })).toEqual({
      base: DEFAULT_THEME.base,
      accent: ACCENTS.violet,
      contrast: 100,
    });
  });
});

describe('the accents', () => {
  it('start with Monochrome and offer no green (Thomas, 2026-12-11)', () => {
    expect(ACCENT_IDS[0]).toBe('monochrome');
    for (const id of ACCENT_IDS) {
      for (const scheme of ['light', 'dark'] as const) {
        const accent = fromHex(
          themeColours(
            themeInputOf({ accent: id, contrast: 'standard' }),
            scheme,
          ).accent ?? '',
        );
        // Greens and teals sit between about 120 and 200 degrees.
        if (accent.c > 0.03) {
          expect(accent.h < 115 || accent.h > 205).toBe(true);
        }
      }
    }
  });
});
