import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(join(import.meta.dirname, 'browser.css'), 'utf8');

/** The body of the rule whose selector is exactly `selector`. */
function body(selector: string): string {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rule = [...plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)].find(
    ([, found = '']) => found.trim() === selector,
  );
  return rule?.[2] ?? '';
}

// A pinned tab is a square one control high with one letter in it. The
// title's usual side padding left that letter 10 px, so a wide one (M, W)
// was cut to "M…" (#1008): the square gives the letter all its width.
describe('pinned tab', () => {
  it('gives its letter the whole square, never an ellipsis', () => {
    const title = body('.browser-tab.pinned button.browser-tab-title');
    expect(title).toMatch(/padding:\s*0;/);
    expect(title).toMatch(/text-overflow:\s*clip;/);
  });
});

// A pinned tab playing sound shows its speaker beside its letter (#855): the
// tab grows to fit both, and the letter keeps its square.
describe('pinned tab playing sound', () => {
  it('grows to fit the speaker and keeps the letter square', () => {
    expect(body('.browser-tab.pinned.sounding')).toMatch(/width:\s*auto;/);
    const title = body('.browser-tab.pinned.sounding button.browser-tab-title');
    expect(title).toMatch(/flex:\s*none;/);
    expect(title).toMatch(/width:\s*var\(--control-height\);/);
  });
});
