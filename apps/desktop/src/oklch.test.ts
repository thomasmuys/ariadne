import { describe, expect, it } from 'vitest';
import { contrastRatio, fromHex, toGamut, toHex, withAlpha } from './oklch.ts';

describe('OKLCH', () => {
  it('turns hex into OKLCH and back without drifting', () => {
    for (const hex of ['#000000', '#ffffff', '#5e6ad2', '#e5484d', '#82807d']) {
      expect(toHex(fromHex(hex))).toBe(hex);
    }
  });

  it('knows the reference values', () => {
    const white = fromHex('#ffffff');
    expect(white.l).toBeCloseTo(1, 3);
    expect(white.c).toBeLessThan(1e-3);
    const red = fromHex('#ff0000');
    expect(red.l).toBeCloseTo(0.628, 2);
    expect(red.c).toBeCloseTo(0.258, 2);
    expect(red.h).toBeCloseTo(29.2, 0);
  });

  it('lowers chroma, keeping lightness and hue, to fit sRGB', () => {
    const wild = { l: 0.9, c: 0.4, h: 270 };
    const fitted = toGamut(wild);
    expect(fitted.l).toBe(0.9);
    expect(fitted.h).toBe(270);
    expect(fitted.c).toBeLessThan(0.1);
    expect(toHex(wild)).toMatch(/^#[0-9a-f]{6}$/);
    expect(toHex({ l: 1.2, c: 0, h: 0 })).toBe('#ffffff');
  });

  it('gives the WCAG contrast ratio', () => {
    expect(contrastRatio('#000000', '#ffffff')).toBeCloseTo(21, 5);
    expect(contrastRatio('#ffffff', '#ffffff')).toBe(1);
    expect(contrastRatio('#767676', '#ffffff')).toBeCloseTo(4.54, 2);
  });

  it('writes a see-through colour and refuses anything but #rrggbb', () => {
    expect(withAlpha('#18171a', 6)).toBe('rgb(24 23 26 / 6%)');
    expect(() => fromHex('red')).toThrow();
    expect(() => fromHex('#fff')).toThrow();
  });
});
