import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const HERE = import.meta.dirname;
const read = (file: string) => readFileSync(join(HERE, file), 'utf8');
const sheets = [
  'theme.css',
  'capture.css',
  ...readdirSync(join(HERE, 'styles'))
    .filter((name) => name.endsWith('.css'))
    .map((name) => join('styles', name)),
];

/**
 * No native checkbox shows in the app (#924): theme.css, which every window
 * loads, draws checkboxes and radio buttons itself, and no sheet brings the
 * OS's look back. Native date and time inputs are refused by lint
 * (`NO_NATIVE_DATES` in eslint.config.js).
 */
describe('native controls', () => {
  it('draws every checkbox and radio button in theme.css', () => {
    const rule =
      /input:is\(\[type='checkbox'\], \[type='radio'\]\) \{([^}]*)\}/.exec(
        read('theme.css'),
      );
    expect(rule?.[1]).toContain('appearance: none;');
  });

  it('never brings back the system look in a view sheet', () => {
    for (const sheet of sheets) {
      const css = read(sheet);
      expect(css, sheet).not.toMatch(
        /accent-color|appearance:\s*(auto|checkbox|radio)/,
      );
    }
  });
});
