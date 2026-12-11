import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// The contrast floors docs/design.md promises, checked on the tokens
// themselves so a colour change can't quietly break them.
const css = readFileSync(join(import.meta.dirname, 'theme.css'), 'utf8');
const darkStart = css.indexOf('@media (prefers-color-scheme: dark)');

function token(name: string, dark: boolean): string {
  const part = dark ? css.slice(darkStart) : css.slice(0, darkStart);
  const hex = new RegExp(`--${name}: (#[0-9a-f]{6});`).exec(part)?.[1];
  if (!hex)
    throw new Error(
      `no --${name}: #rrggbb (lower case) in the ${dark ? 'dark' : 'light'} theme`,
    );
  return hex;
}

function luminance(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return ((hi ?? 0) + 0.05) / ((lo ?? 0) + 0.05);
}

const backgrounds = ['canvas', 'surface', 'selected'];
const labels = [
  '',
  'red-',
  'orange-',
  'yellow-',
  'green-',
  'teal-',
  'blue-',
  'purple-',
  'pink-',
];

describe.each([
  ['light', false],
  ['dark', true],
])('the %s theme', (_name, dark) => {
  const ratio = (fg: string, bg: string) =>
    contrast(token(fg, dark), token(bg, dark));

  it('gives body text at least 7:1 and secondary text 4.5:1', () => {
    for (const bg of backgrounds) {
      expect(ratio('text', bg)).toBeGreaterThanOrEqual(7);
      expect(ratio('text-2', bg)).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps the accent, danger and label text readable', () => {
    for (const bg of ['canvas', 'surface']) {
      expect(ratio('accent', bg)).toBeGreaterThanOrEqual(4.5);
      expect(ratio('danger', bg)).toBeGreaterThanOrEqual(4.5);
    }
    expect(ratio('accent', 'selected')).toBeGreaterThanOrEqual(4.5);
    expect(ratio('on-accent', 'accent')).toBeGreaterThanOrEqual(4.5);
    for (const bg of ['canvas', 'surface']) {
      expect(ratio('field-border', bg)).toBeGreaterThanOrEqual(3);
    }
    expect(ratio('epic', 'epic-bg')).toBeGreaterThanOrEqual(4.5);
    for (const kind of ['new', 'improved', 'fixed']) {
      expect(ratio(`kind-${kind}`, `kind-${kind}-bg`)).toBeGreaterThanOrEqual(
        4.5,
      );
    }
    expect(ratio('text', 'text-highlight')).toBeGreaterThanOrEqual(7);
    expect(ratio('text', 'find-match')).toBeGreaterThanOrEqual(7);
    expect(ratio('text', 'find-match-active')).toBeGreaterThanOrEqual(7);
    expect(ratio('danger', 'danger-bg')).toBeGreaterThanOrEqual(4.5);
    for (const label of labels) {
      expect(
        ratio(`label-${label}fg`, `label-${label}bg`),
      ).toBeGreaterThanOrEqual(4.5);
    }
  });
});
