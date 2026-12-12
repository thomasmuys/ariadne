import { describe, expect, it } from 'vitest';
import {
  ACCENT_IDS,
  ACCENTS,
  DEFAULT_APPEARANCE,
  isAppearance,
  isFamilyName,
  hasDefaultColours,
  readAppearance,
  themeInputOf,
} from './appearance.ts';
import { fromHex } from './oklch.ts';
import { DEFAULT_THEME, themeColours } from './theme-palette.ts';

describe('readAppearance', () => {
  it('reads a saved appearance', () => {
    expect(
      readAppearance({
        accent: 'indigo',
        contrast: 'high',
        pageFont: 'serif',
        pageFamily: '',
      }),
    ).toEqual({
      accent: 'indigo',
      contrast: 'high',
      pageFont: 'serif',
      pageFamily: '',
    });
  });

  it('falls back field by field for anything unknown or missing', () => {
    expect(readAppearance({ accent: 'green', contrast: 'high' })).toEqual({
      accent: 'monochrome',
      contrast: 'high',
      pageFont: 'sans',
      pageFamily: '',
    });
    // A file saved before the page font existed opens in Sans.
    expect(readAppearance({ accent: 'rose' })).toEqual({
      accent: 'rose',
      contrast: 'standard',
      pageFont: 'sans',
      pageFamily: '',
    });
    expect(readAppearance({ pageFont: 'comic' }).pageFont).toBe('sans');
    expect(
      readAppearance({ pageFont: 'installed', pageFamily: 'Fira Sans' }),
    ).toMatchObject({ pageFont: 'installed', pageFamily: 'Fira Sans' });
    // An installed font needs a name the app can use; a preset needs none.
    for (const pageFamily of [undefined, '', 'Evil"; } body {', 3])
      expect(
        readAppearance({ pageFont: 'installed', pageFamily }),
      ).toMatchObject({ pageFont: 'sans', pageFamily: '' });
    expect(
      readAppearance({ pageFont: 'serif', pageFamily: 'Fira Sans' }).pageFamily,
    ).toBe('');
    for (const value of [undefined, null, 'indigo', 3, [], {}]) {
      expect(readAppearance(value)).toEqual(DEFAULT_APPEARANCE);
    }
    // Names of the object's own prototype are not accents.
    expect(readAppearance({ accent: 'toString' }).accent).toBe('monochrome');
  });
});

describe('isAppearance', () => {
  it('accepts only a known accent, contrast and page font', () => {
    expect(
      isAppearance({
        accent: 'blue',
        contrast: 'standard',
        pageFont: 'serif',
        pageFamily: '',
      }),
    ).toBe(true);
    expect(isAppearance({ accent: 'blue', contrast: 'standard' })).toBe(false);
    const blue = { accent: 'blue', contrast: 'standard' };
    expect(
      isAppearance({ ...blue, pageFont: 'installed', pageFamily: 'Calibri' }),
    ).toBe(true);
    expect(
      isAppearance({ ...blue, pageFont: 'installed', pageFamily: '' }),
    ).toBe(false);
    expect(
      isAppearance({ ...blue, pageFont: 'mono', pageFamily: 'Calibri' }),
    ).toBe(false);
    expect(
      isAppearance({ accent: 'blue', contrast: 'high', pageFont: 'mono' }),
    ).toBe(false);
    expect(isAppearance({ accent: 'blue' })).toBe(false);
    expect(isAppearance({ accent: 'teal', contrast: 'high' })).toBe(false);
    expect(isAppearance({ accent: 'blue', contrast: 50 })).toBe(false);
    expect(isAppearance(null)).toBe(false);
  });
});

describe('isFamilyName', () => {
  it('takes what systems name fonts, and nothing that could end a CSS string', () => {
    for (const name of [
      'Calibri',
      'Segoe UI Variable',
      'Noto Sans CJK JP',
      'Source Code Pro',
      'M+ 1p',
      'Gill Sans MT (Bold)',
      'メイリオ',
    ])
      expect(isFamilyName(name), name).toBe(true);
    for (const name of [
      '',
      ' Arial',
      'a"b',
      'a\\b',
      'a;b',
      'a{b}',
      'a\nb',
      'x'.repeat(101),
      3,
    ])
      expect(isFamilyName(name), String(name)).toBe(false);
  });
});

describe('themeInputOf', () => {
  it('gives the default theme for the default appearance', () => {
    expect(hasDefaultColours(DEFAULT_APPEARANCE)).toBe(true);
    expect(
      hasDefaultColours({
        ...DEFAULT_APPEARANCE,
        pageFont: 'serif',
        pageFamily: '',
      }),
    ).toBe(true);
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
