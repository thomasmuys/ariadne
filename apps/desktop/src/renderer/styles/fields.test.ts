import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Every invalid field looks the same, from one rule in base.css keyed on
// `aria-invalid`, so a new field can't miss it and no view draws its own
// (docs/design.md, Field). Covers the main window's sheets and theme.css.
const DIR = import.meta.dirname;
const read = (path: string) => readFileSync(join(DIR, path), 'utf8');
const sheets = [
  ...readdirSync(DIR).filter((name) => name.endsWith('.css')),
  '../theme.css',
];
const INVALID = /aria-invalid|:(user-)?invalid\b/;

/** Each rule's selector and body in `css`, comments taken out. */
function rules(css: string): { selector: string; body: string }[] {
  const plain = css.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...plain.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(
    ([, selector = '', body = '']) => ({ selector: selector.trim(), body }),
  );
}

describe('invalid field', () => {
  it('has one rule in base.css: a danger border and focus ring', () => {
    const found = rules(read('base.css')).filter(({ selector }) =>
      INVALID.test(selector),
    );
    expect(found).toHaveLength(1);
    const [{ selector, body }] = found as [(typeof found)[number]];
    expect(selector).toContain("[aria-invalid='true']");
    expect(body).toMatch(/border-color:\s*var\(--danger\)/);
    expect(body).toMatch(/outline-color:\s*var\(--danger\)/);
  });

  it('is not drawn field by field in other sheets', () => {
    const others = sheets
      .filter((name) => name !== 'base.css')
      .flatMap((name) =>
        rules(read(name))
          .filter(({ selector }) => INVALID.test(selector))
          .map(({ selector }) => `${name}: ${selector}`),
      );
    expect(others).toEqual([]);
  });
});
