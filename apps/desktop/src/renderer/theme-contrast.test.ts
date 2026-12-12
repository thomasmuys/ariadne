import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACCENT_IDS, CONTRAST_IDS, themeInputOf } from '../appearance.ts';
import { contrastRatio, fromHex } from '../oklch.ts';
import {
  DEFAULT_THEME,
  type Scheme,
  type ThemeInput,
  themeColours,
} from '../theme-palette.ts';

// The contrast floors docs/design.md promises, checked on the generated
// colour roles for the default theme and for the accents and contrast levels
// Settings can choose, so no input can quietly break them.
const themes: [string, ThemeInput][] = [
  ['the default theme', DEFAULT_THEME],
  ['the lowest contrast', { ...DEFAULT_THEME, contrast: 0 }],
  ['a higher contrast', { ...DEFAULT_THEME, contrast: 70 }],
  ['the highest contrast', { ...DEFAULT_THEME, contrast: 100 }],
  ['an indigo accent', { ...DEFAULT_THEME, accent: '#5e6ad2' }],
  ['a light yellow accent', { ...DEFAULT_THEME, accent: '#f5d90a' }],
  ['a bright blue accent', { ...DEFAULT_THEME, accent: '#0a84ff' }],
  ['a red accent', { ...DEFAULT_THEME, accent: '#e5484d', contrast: 100 }],
  ['a cool base', { base: '#6b7385', accent: '#d6409f', contrast: 30 }],
  ['a strong base', { base: '#3366cc', accent: '#3366cc', contrast: 50 }],
  // Every accent and contrast level Settings › Appearance offers.
  ...ACCENT_IDS.flatMap((accent) =>
    CONTRAST_IDS.map((contrast): [string, ThemeInput] => [
      `Settings' ${accent} accent at ${contrast} contrast`,
      themeInputOf({ accent, contrast }),
    ]),
  ),
];

const backgrounds = [
  'chrome',
  'canvas',
  'panel',
  'surface',
  'raised',
  'sunken',
  'selected',
];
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

describe.each(themes)('%s', (_name, input) => {
  describe.each<Scheme>(['light', 'dark'])('in %s', (scheme) => {
    const colours = themeColours(input, scheme);
    const role = (name: string) => {
      const value = colours[name];
      if (!value?.startsWith('#'))
        throw new Error(`no --${name}: #rrggbb in the ${scheme} theme`);
      return value;
    };
    const ratio = (fg: string, bg: string) => contrastRatio(role(fg), role(bg));

    it('gives body text at least 7:1 and secondary text 4.5:1', () => {
      for (const bg of backgrounds) {
        expect(ratio('text', bg)).toBeGreaterThanOrEqual(7);
        expect(ratio('text-2', bg)).toBeGreaterThanOrEqual(4.5);
      }
    });

    it("keeps the sidebar's muted rows and keys at 4.5:1 on the chrome", () => {
      // Rows and their keys are --text-2 on the chrome; a key shows over the
      // hover background, a see-through --text laid on the chrome.
      const hover = /^rgb\((\d+) (\d+) (\d+) \/ (\d+)%\)$/.exec(
        colours.hover ?? '',
      );
      if (!hover) throw new Error(`--hover is not rgb(r g b / n%)`);
      const [r, g, b, alpha] = hover.slice(1).map(Number) as [
        number,
        number,
        number,
        number,
      ];
      const chrome = role('chrome');
      const under = [1, 3, 5].map((i) => parseInt(chrome.slice(i, i + 2), 16));
      const hovered = `#${[r, g, b]
        .map((top, i) =>
          Math.round(top * (alpha / 100) + (under[i] ?? 0) * (1 - alpha / 100))
            .toString(16)
            .padStart(2, '0'),
        )
        .join('')}`;
      expect(ratio('text-2', 'chrome')).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(role('text-2'), hovered)).toBeGreaterThanOrEqual(
        4.5,
      );
      // A key shown on the current row.
      expect(ratio('text-2', 'selected')).toBeGreaterThanOrEqual(4.5);
      expect(ratio('text', 'selected')).toBeGreaterThanOrEqual(7);
    });

    it('keeps the accent, danger and label text readable', () => {
      for (const bg of ['chrome', 'canvas', 'surface', 'selected']) {
        expect(ratio('accent', bg)).toBeGreaterThanOrEqual(4.5);
      }
      for (const bg of ['canvas', 'surface', 'raised', 'danger-bg']) {
        expect(ratio('danger', bg)).toBeGreaterThanOrEqual(4.5);
      }
      expect(ratio('on-accent', 'accent')).toBeGreaterThanOrEqual(4.5);
      for (const bg of ['chrome', 'canvas', 'surface', 'raised']) {
        expect(ratio('field-border', bg)).toBeGreaterThanOrEqual(3);
      }
      expect(ratio('epic', 'epic-bg')).toBeGreaterThanOrEqual(4.5);
      for (const kind of ['new', 'improved', 'fixed']) {
        expect(ratio(`kind-${kind}`, `kind-${kind}-bg`)).toBeGreaterThanOrEqual(
          4.5,
        );
      }
      for (const name of ['note', 'tip', 'important', 'warning', 'caution']) {
        expect(
          ratio(`callout-${name}`, `callout-${name}-bg`),
        ).toBeGreaterThanOrEqual(4.5);
      }
      for (const name of ['keyword', 'string', 'number', 'title', 'attr']) {
        expect(ratio(`code-${name}`, 'surface')).toBeGreaterThanOrEqual(4.5);
      }
      for (const name of ['priority-medium', 'priority-high']) {
        expect(ratio(name, 'surface')).toBeGreaterThanOrEqual(4.5);
      }
      for (const name of ['highlight', 'text-highlight', 'find-match']) {
        expect(ratio('text', name)).toBeGreaterThanOrEqual(7);
      }
      expect(ratio('text', 'find-match-active')).toBeGreaterThanOrEqual(7);
      expect(ratio('danger-strong', 'danger-bg')).toBeGreaterThanOrEqual(7);
      for (const label of labels) {
        expect(
          ratio(`label-${label}fg`, `label-${label}bg`),
        ).toBeGreaterThanOrEqual(4.5);
      }
    });

    it('draws status marks at least 3:1 on the page', () => {
      for (const mark of ['ok', 'pending', 'doing', 'done']) {
        for (const bg of ['canvas', 'surface']) {
          expect(ratio(`status-${mark}`, bg)).toBeGreaterThanOrEqual(3);
        }
      }
    });

    it('stacks the layers from the dim chrome to the raised surface', () => {
      const l = (name: string) => fromHex(role(name)).l;
      const up = scheme === 'dark' ? 1 : -1;
      // Light raises towards white, dark towards grey: the chrome is dimmest.
      if (scheme === 'dark') {
        expect(l('chrome')).toBeLessThan(l('canvas'));
        expect(l('panel')).toBeLessThan(l('raised'));
      } else {
        expect(l('chrome')).toBeLessThan(l('canvas'));
        expect(l('canvas')).toBeLessThan(l('panel'));
      }
      expect(up * (l('border') - l('hairline'))).toBeGreaterThan(0);
    });
  });
});

describe('the contrast level', () => {
  it('pushes text and borders further from the backgrounds as it rises', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const at = (contrast: number) =>
        themeColours({ ...DEFAULT_THEME, contrast }, scheme);
      const [low, high] = [at(0), at(100)];
      for (const fg of ['text', 'text-2', 'border', 'field-border']) {
        expect(
          contrastRatio(high[fg] ?? '', high.surface ?? ''),
        ).toBeGreaterThan(contrastRatio(low[fg] ?? '', low.surface ?? ''));
      }
    }
  });
});

describe('the default theme', () => {
  it('is monochrome and has no green: grey neutrals, near-black or near-white accent', () => {
    const light = themeColours(DEFAULT_THEME, 'light');
    const dark = themeColours(DEFAULT_THEME, 'dark');
    for (const colours of [light, dark]) {
      for (const name of [...backgrounds, 'accent', 'text', 'border']) {
        expect(fromHex(colours[name] ?? '').c).toBeLessThan(0.02);
      }
    }
    expect(fromHex(light.accent ?? '').l).toBeLessThan(0.35);
    expect(fromHex(dark.accent ?? '').l).toBeGreaterThan(0.85);
  });

  it('shows the three task states as grey, amber and indigo', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const colours = themeColours(DEFAULT_THEME, scheme);
      expect(fromHex(colours['status-todo'] ?? '').c).toBeLessThan(0.02);
      const hue = (name: string) => fromHex(colours[name] ?? '').h;
      expect(hue('status-doing')).toBeGreaterThan(55);
      expect(hue('status-doing')).toBeLessThan(95);
      expect(hue('status-done')).toBeGreaterThan(255);
      expect(hue('status-done')).toBeLessThan(300);
    }
  });
});

describe("the guide's What's new page", () => {
  // It can't load theme.css, so it copies the kind colours: keep them in step.
  const page = readFileSync(
    join(import.meta.dirname, '../../../../guide/reference/whats-new.md'),
    'utf8',
  );
  it('copies the kinds of change as the generator makes them', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const colours = themeColours(DEFAULT_THEME, scheme);
      const prefix = scheme === 'dark' ? ':global(.dark) ' : '\n';
      for (const kind of ['new', 'improved', 'fixed']) {
        expect(page).toContain(
          `${prefix}.kind-${kind} {\n  --kind: ${colours[`kind-${kind}`]};\n  --kind-bg: ${colours[`kind-${kind}-bg`]};`,
        );
      }
    }
  });
});
